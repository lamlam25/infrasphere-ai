"""
Knowledge Grid Router: Document ingestion, RAG Q&A,
Knowledge Graph, and Contradiction Detection.
"""
from __future__ import annotations

import asyncio
import os
import re
import uuid
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.database import get_db
from app.core.exceptions import NotFoundError, ValidationError
from app.core.security import get_current_user, require_role
from app.knowledge.answer_generator import RAGAnswerGenerator
from app.knowledge.bangla import contains_bengali, translate_to_english
from app.knowledge.chunking import TextChunker
from app.knowledge.contradiction import ContradictionDetector
from app.knowledge.graph_builder import KnowledgeGraphBuilder
from app.knowledge.retrieval import RetrievalEngine
from app.models.document import Document, DocumentChunk, DocumentStatus, DocumentVisibility
from app.models.user import User

router = APIRouter(prefix="/knowledge", tags=["knowledge"])
chunker = TextChunker()
retrieval_engine = RetrievalEngine()
graph_builder = KnowledgeGraphBuilder()
contradiction_detector = ContradictionDetector()


def _build_answer_generator() -> RAGAnswerGenerator:
    """Pick the real configured provider, or the labelled mock.

    The generator itself always marks mock output with [MOCK_MODE], and the
    response exposes `generation_mode` so the UI can label it too.
    """
    settings = get_settings()
    provider = (settings.llm_provider or "").strip().lower()
    if provider in ("gemini", "openai", "openai_compatible", "groq") and settings.llm_api_keys:
        return RAGAnswerGenerator(llm_provider=provider)
    return RAGAnswerGenerator(llm_provider="mock")


answer_generator = _build_answer_generator()


class QueryRequest(BaseModel):
    """Knowledge query request.

    `query` is the field the frontend sends; `question` is retained as an
    alias so existing API clients keep working. Exactly one of them must be
    supplied.
    """

    question: Optional[str] = None
    query: Optional[str] = None
    incident_id: Optional[str] = None
    language: str = "en"
    top_k: int = 5

    def resolved_question(self) -> str:
        """Return the effective question text, whichever alias was supplied."""
        text = (self.query or self.question or "").strip()
        if not text:
            raise ValidationError(
                "A knowledge query requires a non-empty 'query' (or 'question') field."
            )
        return text


@router.post("/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    visibility: str = Form("public"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("analyst", "manager", "admin")),
):
    """Upload PDF, TXT, or Markdown document for automatic ingestion and chunking."""
    filename = file.filename or "uploaded_doc"
    ext = os.path.splitext(filename)[1].lower()

    if ext not in [".pdf", ".txt", ".md", ".markdown"]:
        raise ValidationError(f"Unsupported format '{ext}'. Allowed: .pdf, .txt, .md")

    content_bytes = await file.read()
    if len(content_bytes) > 10 * 1024 * 1024:
        raise ValidationError("File exceeds 10MB maximum upload limit")

    text_content = ""
    if ext == ".pdf":
        try:
            import fitz
            doc = fitz.open(stream=content_bytes, filetype="pdf")
            for page in doc:
                text_content += page.get_text() + "\n"
        except Exception as e:
            text_content = f"Error extracting PDF text: {e}"
    else:
        text_content = content_bytes.decode("utf-8", errors="replace")

    doc_id = f"DOC-{uuid.uuid4().hex[:6].upper()}"
    doc_title = title or filename

    # Create document record
    doc_record = Document(
        id=doc_id,
        organization_id=current_user.organization_id,
        title=doc_title,
        file_path=filename,
        file_hash=uuid.uuid4().hex,
        file_type=ext[1:],
        version=1,
        status=DocumentStatus.indexed,
        visibility=DocumentVisibility(visibility) if visibility in [v.value for v in DocumentVisibility] else DocumentVisibility.public,
        uploaded_by=current_user.id,
        is_synthetic=True,
    )
    db.add(doc_record)

    # Chunk text
    raw_chunks = chunker.chunk(text_content, {"document_id": doc_id, "title": doc_title})
    for idx, c in enumerate(raw_chunks):
        chunk_rec = DocumentChunk(
            id=f"CHK-{uuid.uuid4().hex[:6].upper()}",
            document_id=doc_id,
            chunk_index=idx,
            page_number=c.get("page_number", 1),
            content=c.get("content", ""),
            metadata_json={"title": doc_title, "chunk_index": idx},
        )
        db.add(chunk_rec)

    await db.commit()

    return {
        "success": True,
        "document_id": doc_id,
        "title": doc_title,
        "chunks_created": len(raw_chunks),
        "status": "indexed",
    }


@router.get("/documents")
async def list_documents(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    res = await db.execute(select(Document).order_by(Document.created_at.desc()))
    docs = res.scalars().all()
    return [
        {
            "id": d.id,
            "title": d.title,
            "file_type": d.file_type,
            "version": d.version,
            "status": d.status.value if hasattr(d.status, "value") else str(d.status),
            "visibility": d.visibility.value if hasattr(d.visibility, "value") else str(d.visibility),
            "is_synthetic": d.is_synthetic,
            "created_at": d.created_at.isoformat() if d.created_at else None,
        }
        for d in docs
    ]


@router.get("/documents/{id}")
async def get_document_details(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    res = await db.execute(select(Document).where(Document.id == id))
    doc = res.scalar_one_or_none()
    if not doc:
        raise NotFoundError(f"Document '{id}' not found")

    res_chunks = await db.execute(select(DocumentChunk).where(DocumentChunk.document_id == id))
    chunks = res_chunks.scalars().all()

    return {
        "id": doc.id,
        "title": doc.title,
        "file_type": doc.file_type,
        "version": doc.version,
        "status": doc.status.value if hasattr(doc.status, "value") else str(doc.status),
        "chunk_count": len(chunks),
        "chunks": [
            {
                "id": c.id,
                "chunk_index": c.chunk_index,
                "page_number": c.page_number,
                "content": c.content,
            }
            for c in chunks
        ],
    }


@router.delete("/documents/{id}")
async def delete_document(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("manager", "admin")),
):
    res = await db.execute(select(Document).where(Document.id == id))
    doc = res.scalar_one_or_none()
    if not doc:
        raise NotFoundError(f"Document '{id}' not found")
    await db.delete(doc)
    await db.commit()
    return {"success": True, "message": f"Document '{id}' deleted"}


@router.post("/query")
async def query_knowledge_grid(
    req: QueryRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """RAG question answering: retrieve evidence chunks, then answer with citations.

    Retrieval uses the shared RetrievalEngine (vector search + keyword boost +
    reranking) when a vector store is configured, and falls back to a scored
    SQL chunk lookup otherwise. The response exposes both the internal
    `answer_status` / `sources` fields and the frontend-facing `abstained` /
    `citations` fields so no client has to guess.
    """
    question = req.resolved_question()

    # The guidelines are in English, so a Bengali question is translated for
    # retrieval only, and the answer is written back in Bengali.
    language = req.language
    retrieval_query = question
    if contains_bengali(question):
        language = "bn"
        retrieval_query = await translate_to_english(question)

    chunks = await _retrieve_chunks(db, retrieval_query, req.top_k)

    # generate() may call the LLM with a blocking HTTP request (up to 30s);
    # run it in a worker thread so the event loop keeps serving others.
    answer_res = await asyncio.to_thread(
        answer_generator.generate,
        question=question,
        chunks=chunks,
        language=language,
    )

    sources = answer_res.get("sources", [])
    citations = [
        f"[{s.get('document_title') or s.get('document_id') or 'DOC'} p.{s.get('page', 1)}]"
        for s in sources
    ]

    return {
        **answer_res,
        # Frontend-facing aliases
        "abstained": answer_res.get("answer_status") == "insufficient_evidence",
        "citations": citations,
        "chunks_used": len(chunks),
        # The English text used to search, when the question was not English.
        "translated_query": retrieval_query if retrieval_query != question else None,
        # Lets the UI label mock output instead of presenting it as a model answer.
        "is_mock": str(answer_res.get("generation_mode", "")).startswith("mock"),
        # Explains a provider failure (quota exhausted, bad key, network) so
        # the UI can say why the live model was not used.
        "provider_failure_reason": answer_res.get("provider_failure_reason"),
    }


async def _retrieve_chunks(
    db: AsyncSession, question: str, top_k: int
) -> List[Dict[str, Any]]:
    """Retrieve and score the chunks most relevant to *question*.

    Prefers the vector-backed RetrievalEngine; falls back to a scored SQL
    lookup over DocumentChunk when no vector store is configured. Either way
    the returned score reflects real overlap with the question text — there
    is no flat default that would make every chunk look equally relevant.
    """
    vector_chunks = retrieval_engine.retrieve(question, top_k=top_k)
    if vector_chunks:
        return vector_chunks

    res_chunks = await db.execute(select(DocumentChunk).limit(200))
    all_chunks = res_chunks.scalars().all()

    query_tokens = {
        t for t in re.findall(r"\b\w{3,}\b", question.lower())
    }
    scored = []
    for c in all_chunks:
        content_tokens = set(re.findall(r"\b\w{3,}\b", c.content.lower()))
        overlap = len(query_tokens & content_tokens)
        score = overlap / len(query_tokens) if query_tokens else 0.0
        if score <= 0:
            continue
        scored.append(
            {
                "chunk_id": c.id,
                "document_id": c.document_id,
                "page_number": c.page_number,
                "content": c.content,
                "score": round(score, 4),
                "metadata": c.metadata_json or {},
            }
        )

    scored.sort(key=lambda x: -x["score"])
    return scored[:top_k]


@router.get("/graph")
async def get_knowledge_graph(
    center_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return nodes and edges formatted for React Flow knowledge graph visualization.

    The graph is rebuilt from the live tables on each request so it always
    reflects what is actually stored, rather than a snapshot taken at startup.
    """
    await graph_builder.rebuild_from_db_async(db)
    return graph_builder.get_graph_data(center_id)


@router.get("/conflicts")
async def get_document_conflicts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Detect and return contradictory statements across operational documents."""
    res_chunks = await db.execute(select(DocumentChunk))
    chunks = [
        {
            "chunk_id": c.id,
            "document_id": c.document_id,
            "content": c.content,
            "page_number": c.page_number,
            "metadata": c.metadata_json or {},
        }
        for c in res_chunks.scalars().all()
    ]
    conflicts = contradiction_detector.detect(chunks)
    return {
        "total_conflicts_found": len(conflicts),
        "conflicts": conflicts,
    }


@router.get("/contradictions")
async def get_document_contradictions(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return cross-document contradictions as a flat list for the UI.

    The React Knowledge page renders each contradiction directly from the
    array, so this route returns the list itself rather than the wrapped
    object that /knowledge/conflicts returns.
    """
    res_chunks = await db.execute(select(DocumentChunk))
    chunks = [
        {
            "chunk_id": c.id,
            "document_id": c.document_id,
            "content": c.content,
            "page_number": c.page_number,
            "metadata": c.metadata_json or {},
        }
        for c in res_chunks.scalars().all()
    ]
    conflicts = contradiction_detector.detect(chunks)

    return [
        {
            "asset_id": c.get("entity", ""),
            "entity": c.get("entity", ""),
            "severity": c.get("severity", "medium"),
            "explanation": (
                f"'{c.get('claim_a', '')}' ({c.get('doc_a_title', c.get('doc_a', '?'))}) "
                f"conflicts with '{c.get('claim_b', '')}' "
                f"({c.get('doc_b_title', c.get('doc_b', '?'))}) "
                f"[status {c.get('status_a')} vs {c.get('status_b')}]"
            ),
            "source_a": c.get("doc_a_title", c.get("doc_a", "")),
            "source_b": c.get("doc_b_title", c.get("doc_b", "")),
            "document_a": c.get("doc_a"),
            "document_b": c.get("doc_b"),
            "requires_human_resolution": c.get("requires_human_resolution", True),
        }
        for c in conflicts
    ]
