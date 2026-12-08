"""The fallback LLM key is used when the main key is rate limited."""
import httpx

from app.config import get_settings
from app.core import llm as llm_module
from app.knowledge.answer_generator import RAGAnswerGenerator

CHUNKS = [{"chunk_id": "c1", "document_id": "DOC-1", "content": "Close the road at 0.3 m of water.", "score": 1.0}]


def _fake_post(calls):
    def post(url, json=None, headers=None, timeout=None):
        key = headers["Authorization"].split()[-1]
        calls.append(key)
        request = httpx.Request("POST", url)
        if key == "main":
            return httpx.Response(429, json={"error": "rate limited"}, request=request)
        return httpx.Response(200, json={"choices": [{"message": {"content": "Close it."}}]}, request=request)

    return post


def test_answer_uses_fallback_key_after_429(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "llm_provider", "groq")
    monkeypatch.setattr(settings, "llm_api_key", "main")
    monkeypatch.setattr(settings, "llm_api_key_fallback", "backup")
    calls = []
    monkeypatch.setattr(httpx, "post", _fake_post(calls))

    result = RAGAnswerGenerator(llm_provider="groq").generate("When to close the road?", CHUNKS)
    assert calls == ["main", "backup"]
    assert result["answer"] == "Close it."
    assert result["generation_mode"] == "groq"


def test_keys_skip_blank_and_duplicate(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "llm_api_key", "a")
    monkeypatch.setattr(settings, "llm_api_key_fallback", "a")
    assert settings.llm_api_keys == ["a"]
    monkeypatch.setattr(settings, "llm_api_key_fallback", "")
    assert settings.llm_api_keys == ["a"]
    assert llm_module._KeyUnusableError
