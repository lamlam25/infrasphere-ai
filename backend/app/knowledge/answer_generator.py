"""RAG Answer Generator for the Knowledge Grid."""
from __future__ import annotations

import logging
import os
import textwrap
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

_MOCK_MODE_LABEL = "[MOCK_MODE]"
_MAX_CONTEXT_CHARS = 3000
_MIN_CHUNKS_FOR_GROUNDED = 1
_MIN_SCORE_THRESHOLD = 0.05


class RAGAnswerGenerator:
    """
    Generates answers from retrieved chunks.

    When an LLM is configured it will call it; otherwise it falls back to a
    deterministic mock that extracts key sentences from the top chunks.
    All mock answers are clearly labelled with MOCK_MODE.
    """

    def __init__(self, llm_provider: str = "mock", llm_config: Optional[Dict] = None):
        self.llm_provider = llm_provider
        self.llm_config = llm_config or {}

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def generate(
        self,
        question: str,
        chunks: List[Dict[str, Any]],
        language: str = "en",
    ) -> Dict[str, Any]:
        """
        Returns:
            {
              query, answer, language, answer_status,
              sources: [{document_id, document_title, page, chunk_id, excerpt}],
              limitations, generation_mode
            }

        answer_status:
            grounded               — answer fully supported by retrieved chunks
            partially_grounded     — answer uses some but not all retrieved chunks
            insufficient_evidence  — no useful chunks found
            generation_failed      — LLM/mock raised an exception
        """
        # Build sources from chunks (only use ones above threshold)
        usable_chunks = [
            c for c in chunks if c.get("score", c.get("combined_score", 1.0)) >= _MIN_SCORE_THRESHOLD
        ]

        sources = self._build_sources(usable_chunks)

        if not usable_chunks:
            return {
                "query": question,
                "answer": (
                    "এই প্রশ্নের উত্তর দেওয়ার মতো যথেষ্ট তথ্য জ্ঞানভান্ডারে পাওয়া যায়নি। "
                    "বিশেষজ্ঞের পরামর্শ নিন অথবা প্রাসঙ্গিক নথি আপলোড করুন।"
                    if language == "bn"
                    else "I could not find sufficient information in the knowledge base to answer this question. "
                    "Please consult domain experts or upload relevant documents."
                ),
                "language": language,
                "answer_status": "insufficient_evidence",
                "sources": [],
                "limitations": ["No relevant documents found in the knowledge base."],
                "generation_mode": "abstention",
                "provider_failure_reason": None,
            }

        failure_reason: Optional[str] = None
        try:
            if self.llm_provider != "mock":
                # _llm_answer returns None when the provider could not be
                # reached. The mode has to reflect what was actually used,
                # otherwise the UI would label mock prose as a live model
                # answer.
                answer, failure_reason = self._llm_answer(
                    question, usable_chunks, language
                )
                if answer is None:
                    generation_mode = f"mock {_MOCK_MODE_LABEL}"
                    answer = self._mock_answer(question, usable_chunks)
                else:
                    generation_mode = self.llm_provider
            else:
                answer = self._mock_answer(question, usable_chunks)
                generation_mode = f"mock {_MOCK_MODE_LABEL}"
                # The provider is configured as a mock, so no live model was
                # attempted. The reason is still reported, because the
                # operator has to be able to tell that the answer did not
                # come from a real language model.
                failure_reason = (
                    "The knowledge provider is configured in mock mode, so no "
                    "live language model was called."
                )

            answer_status = (
                "grounded"
                if len(usable_chunks) >= _MIN_CHUNKS_FOR_GROUNDED
                else "partially_grounded"
            )
        except Exception as exc:
            logger.error("Answer generation failed: %s", exc)
            return {
                "query": question,
                "answer": f"Answer generation failed: {exc}",
                "language": language,
                "answer_status": "generation_failed",
                "sources": sources,
                "limitations": [str(exc)],
                "generation_mode": "failed",
            }

        limitations: List[str] = []
        if generation_mode.startswith("mock"):
            limitations.append(
                "This answer was generated in MOCK_MODE without a real language model. "
                "It is derived mechanically from retrieved document excerpts."
            )
        if len(usable_chunks) < 3:
            limitations.append("Answer is based on fewer than 3 retrieved chunks; may be incomplete.")

        return {
            "query": question,
            "answer": answer,
            "language": language,
            "answer_status": answer_status,
            "sources": sources,
            "limitations": limitations,
            "generation_mode": generation_mode,
            # Explains why a live provider was not used, when that happened.
            "provider_failure_reason": failure_reason,
        }

    # ------------------------------------------------------------------
    # Context builder
    # ------------------------------------------------------------------

    def _build_context(self, chunks: List[Dict[str, Any]]) -> str:
        """Concatenate chunk contents, truncated to _MAX_CONTEXT_CHARS."""
        parts = []
        total = 0
        for i, c in enumerate(chunks, start=1):
            snippet = c.get("content", "").strip()
            prefix = f"[Excerpt {i}]"
            entry = f"{prefix}\n{snippet}"
            if total + len(entry) > _MAX_CONTEXT_CHARS:
                remaining = _MAX_CONTEXT_CHARS - total
                if remaining > 50:
                    parts.append(entry[:remaining] + "…")
                break
            parts.append(entry)
            total += len(entry)
        return "\n\n".join(parts)

    # ------------------------------------------------------------------
    # Mock answer (no LLM)
    # ------------------------------------------------------------------

    def _mock_answer(self, question: str, chunks: List[Dict[str, Any]]) -> str:
        """
        Deterministic answer assembled from top chunk sentences.
        Clearly marked as MOCK_MODE — never invents citations.
        """
        import re

        def top_sentences(text: str, n: int = 3) -> List[str]:
            q_words = set(re.findall(r"\b\w{3,}\b", question.lower()))
            sentences = re.split(r"(?<=[.!?])\s+", text)
            scored = []
            for s in sentences:
                s = s.strip()
                if len(s) < 20:
                    continue
                s_words = set(re.findall(r"\b\w{3,}\b", s.lower()))
                overlap = len(q_words & s_words)
                scored.append((overlap, s))
            scored.sort(key=lambda x: -x[0])
            return [s for _, s in scored[:n]]

        answer_parts: List[str] = [f"{_MOCK_MODE_LABEL} (No LLM configured — answer extracted mechanically)\n"]

        for i, chunk in enumerate(chunks[:3], start=1):
            sentences = top_sentences(chunk.get("content", ""), n=2)
            if sentences:
                answer_parts.append(f"Based on Excerpt {i}: " + " ".join(sentences))

        if len(answer_parts) == 1:
            answer_parts.append("No specific sentences matched the query in the retrieved excerpts.")

        return "\n\n".join(answer_parts)

    # ------------------------------------------------------------------
    # LLM answer (stub — replace with real provider)
    # ------------------------------------------------------------------

    def _llm_answer(
        self, question: str, chunks: List[Dict[str, Any]], language: str
    ) -> Tuple[Optional[str], Optional[str]]:
        """Try each configured key; move on when one is rate limited or rejected."""
        from app.config import get_settings

        keys = get_settings().llm_api_keys or [""]
        answer, reason = None, None
        for index, key in enumerate(keys):
            answer, reason, retry = self._llm_answer_with_key(question, chunks, language, key)
            if answer is not None or not retry:
                break
            if index + 1 < len(keys):
                logger.warning("LLM key %d failed (%s); trying the fallback key.", index + 1, reason)
        return answer, reason

    def _llm_answer_with_key(
        self, question: str, chunks: List[Dict[str, Any]], language: str, api_key: str
    ) -> Tuple[Optional[str], Optional[str], bool]:
        """Generate an answer with the live LLM.

        Returns a ``(answer, failure_reason)`` pair. The answer is None when
        the provider is unreachable or returns no usable content; the reason
        explains why, so the caller can fall back to the mock answer and tell
        the operator exactly what went wrong instead of silently degrading.
        """
        context = self._build_context(chunks)
        from app.config import get_settings
        settings = get_settings()

        if settings.llm_provider in (
            "gemini",
            "openai_compatible",
            "openai",
            "groq",
        ) and api_key:
            try:
                prompt = (
                    f"You are InfraSphere AI Knowledge Grid expert.\n"
                    f"Answer the question using ONLY the provided operational document excerpts.\n"
                    f"Cite documents like [DOC-FLD-01 p.1].\n\n"
                    f"EXCERPTS:\n{context}\n\n"
                    f"QUESTION: {question}\n\n"
                    + (
                        "LANGUAGE: Write the whole answer in Bengali (বাংলা). The "
                        "excerpts are in English; translate what they say. Keep "
                        "numbers, units and citations as they are.\n\n"
                        if language == "bn"
                        else "LANGUAGE: English\n\n"
                    )
                    + "ANSWER:"
                )
                import httpx

                provider = (settings.llm_provider or "").strip().lower()
                if provider in ("openai", "openai_compatible", "groq"):
                    # OpenAI chat-completions dialect. The base URL comes from
                    # the shared resolver, so a vendor-specific provider
                    # always reaches its own endpoint.
                    from app.core.llm import resolve_openai_compatible_base_url

                    base_url = resolve_openai_compatible_base_url(
                        provider, settings.llm_base_url
                    )
                    url = f"{base_url}/chat/completions"
                    payload = {
                        "model": settings.llm_model or "llama-3.3-70b-versatile",
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": 0.2,
                        "max_tokens": 1024,
                    }
                    headers = {
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    }
                    res = httpx.post(
                        url, json=payload, headers=headers, timeout=30.0
                    )
                else:
                    model_name = settings.llm_model or "gemini-flash-latest"
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
                    payload = {"contents": [{"parts": [{"text": prompt}]}]}
                    headers = None
                    res = httpx.post(url, json=payload, timeout=20.0)

                if res.status_code == 200:
                    data = res.json()
                    if provider in ("openai", "openai_compatible", "groq"):
                        choices = data.get("choices") or []
                        if choices:
                            text = (
                                choices[0].get("message", {}).get("content") or ""
                            ).strip()
                            if text:
                                return text, None, False
                        logger.warning(
                            "%s returned no usable content for the request.",
                            provider,
                        )
                        return None, (
                            f"The {provider} API returned a response with no "
                            "usable content."
                        ), False
                    candidates = data.get("candidates", [])
                    if candidates:
                        parts = candidates[0].get("content", {}).get("parts", [])
                        if parts:
                            text = parts[0].get("text", "").strip()
                            if text:
                                return text, None, False
                    logger.warning(
                        "Gemini returned no usable content for the request."
                    )
                    return None, (
                        "The Gemini API returned a response with no usable "
                        "content."
                    ), False
                provider_label = provider.upper()
                if res.status_code == 429:
                    reason = (
                        f"The {provider_label} API quota is exhausted (HTTP 429). The "
                        "free tier allows a limited number of requests per "
                        "day; the quota resets shortly. Raise the API key's "
                        "billing tier or wait for the reset to get live "
                        "model answers."
                    )
                    logger.warning(
                        "%s quota exhausted: %s", provider_label, res.text[:300]
                    )
                    return None, reason, True
                if res.status_code in (401, 403):
                    reason = (
                        f"The {provider_label} API rejected the configured API key "
                        f"(HTTP {res.status_code}). Check that LLM_API_KEY is "
                        "valid and the provider is enabled for this account."
                    )
                    logger.warning(
                        "%s rejected the API key: %s",
                        provider_label,
                        res.text[:300],
                    )
                    return None, reason, True

                reason = (
                    f"The {provider_label} API request failed with HTTP "
                    f"{res.status_code}."
                )
                logger.warning(
                    "%s request failed with status %s: %s",
                    provider_label,
                    res.status_code,
                    res.text[:300],
                )
                return None, reason, False
            except Exception as e:
                logger.warning(
                    "Live %s answer generation error: %s — falling back to "
                    "extracted sentences",
                    (settings.llm_provider or "").upper(),
                    e,
                )
                return None, (
                    f"The {(settings.llm_provider or '').upper()} API could not "
                    f"be reached: {e}"
                ), False

        return None, f"No usable '{settings.llm_provider}' provider is configured.", False

    # ------------------------------------------------------------------
    # Sources builder
    # ------------------------------------------------------------------

    @staticmethod
    def _build_sources(chunks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        sources = []
        for c in chunks:
            meta = c.get("metadata", {})
            sources.append(
                {
                    "document_id": c.get("document_id"),
                    "document_title": meta.get("title", meta.get("file_path", "Unknown")),
                    "page": meta.get("page_number", c.get("page_number", 1)),
                    "chunk_id": c.get("chunk_id"),
                    "excerpt": textwrap.shorten(c.get("content", ""), width=200, placeholder="…"),
                }
            )
        return sources
