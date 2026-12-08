"""Bengali questions find the English guidelines and are answered in Bengali."""
import pytest
from httpx import ASGITransport, AsyncClient

from app.api import knowledge
from app.core import llm as llm_module
from app.core.exceptions import ServiceUnavailableError
from app.knowledge import bangla
from app.knowledge.answer_generator import RAGAnswerGenerator
from app.main import app

QUESTION = "বন্যায় রাস্তা ডুবে গেলে ভারী যানবাহন কখন বন্ধ করতে হবে?"


def test_glossary_handles_suffixes_and_bengali_digits():
    assert bangla.contains_bengali(QUESTION)
    assert not bangla.contains_bengali("When is a road closed?")
    terms = bangla.glossary_translate(QUESTION).split()
    for word in ("flood", "road", "submerged", "heavy", "vehicles", "close"):
        assert word in terms
    assert "0.45" in bangla.glossary_translate("পানি ০.৪৫ মিটার")


@pytest.mark.asyncio
async def test_bengali_question_retrieves_english_guidelines(monkeypatch):
    async def no_model(*args, **kwargs):
        raise ServiceUnavailableError("offline")

    # No network: the glossary translates and the labelled mock answers.
    monkeypatch.setattr(llm_module.llm_client, "generate", no_model)
    monkeypatch.setattr(knowledge, "answer_generator", RAGAnswerGenerator(llm_provider="mock"))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        login = await ac.post(
            "/api/v1/auth/login", json={"email": "manager@infrasphere.bd", "password": "Demo1234!"}
        )
        h = {"Authorization": f"Bearer {login.json()['access_token']}"}
        res = await ac.post("/api/v1/knowledge/query", json={"query": QUESTION}, headers=h)

    body = res.json()
    assert res.status_code == 200, body
    assert body["language"] == "bn"
    assert body["chunks_used"] > 0
    assert body["abstained"] is False
    assert "road" in body["translated_query"]
