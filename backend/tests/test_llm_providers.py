"""LLM provider routing tests.

The provider dispatch decides which upstream API a request goes to. A wrong
branch sends traffic to the wrong vendor or rejects a valid key, so each
supported provider is pinned here without making a network call.
"""
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.core.exceptions import ServiceUnavailableError
from app.core.llm import LLMClient, resolve_openai_compatible_base_url


def test_vendor_provider_ignores_a_foreign_base_url():
    """A named provider must reach its own endpoint.

    A stale base URL left in the environment must not send one provider's
    traffic to another vendor.
    """
    groq = resolve_openai_compatible_base_url(
        "groq", "https://generativelanguage.googleapis.com/v1beta/openai/"
    )
    assert groq == "https://api.groq.com/openai/v1"

    openai = resolve_openai_compatible_base_url("openai", "https://api.groq.com/openai/v1")
    assert openai == "https://api.openai.com/v1"


def test_generic_compatible_provider_honours_a_custom_base_url():
    """The generic provider exists to target an arbitrary endpoint."""
    url = resolve_openai_compatible_base_url(
        "openai_compatible", "https://my-vendor.example/v1/"
    )
    assert url == "https://my-vendor.example/v1"


def _client(provider: str, base_url: str = "", model: str = "") -> LLMClient:
    client = LLMClient()
    client.settings = client.settings.model_copy(
        update={
            "llm_provider": provider,
            "llm_api_key": "test-key",
            "llm_base_url": base_url,
            "llm_model": model,
        }
    )
    return client


def _mock_response(status: int = 200, payload: dict = None) -> httpx.Response:
    return httpx.Response(
        status_code=status,
        json=payload or {},
        request=httpx.Request("POST", "https://example.test"),
    )


@pytest.mark.asyncio
async def test_groq_key_is_not_rejected_by_an_sk_prefix_check():
    """Groq keys start with `gsk_`, not `sk-`.

    An earlier implementation only entered the OpenAI branch when the key
    began with `sk-`, which silently rejected every Groq key.
    """
    client = _client("groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b")

    captured = {}

    async def fake_post(self, url, **kwargs):
        captured["url"] = url
        captured["json"] = kwargs.get("json", {})
        captured["headers"] = kwargs.get("headers", {})
        return _mock_response(
            200,
            {"choices": [{"message": {"content": "live answer"}}]},
        )

    with patch.object(httpx.AsyncClient, "post", fake_post):
        result = await client.generate("hello")

    assert result == "live answer"
    assert captured["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert captured["headers"]["Authorization"] == "Bearer test-key"
    assert captured["json"]["model"] == "openai/gpt-oss-120b"


@pytest.mark.asyncio
async def test_groq_is_not_routed_to_gemini_even_with_a_gemini_base_url():
    """A leftover Gemini base URL must not hijack a Groq provider."""
    client = _client(
        "groq",
        "https://generativelanguage.googleapis.com/v1beta/openai/",
        "openai/gpt-oss-120b",
    )

    captured = {}

    async def fake_post(self, url, **kwargs):
        captured["url"] = url
        return _mock_response(
            200,
            {"choices": [{"message": {"content": "from groq"}}]},
        )

    with patch.object(httpx.AsyncClient, "post", fake_post):
        result = await client.generate("hello")

    assert result == "from groq"
    assert "groq" in captured["url"] or "api.groq.com" in captured["url"], (
        f"request went to {captured['url']} instead of Groq"
    )


@pytest.mark.asyncio
async def test_gemini_provider_uses_the_gemini_endpoint():
    """The Gemini branch must still call the native Gemini API."""
    client = _client("gemini", "", "gemini-flash-latest")

    captured = {}

    async def fake_post(self, url, **kwargs):
        captured["url"] = url
        return _mock_response(
            200,
            {"candidates": [{"content": {"parts": [{"text": "gemini answer"}]}}]},
        )

    with patch.object(httpx.AsyncClient, "post", fake_post):
        result = await client.generate("hello")

    assert result == "gemini answer"
    assert "generativelanguage.googleapis.com" in captured["url"]


@pytest.mark.asyncio
async def test_missing_api_key_raises_a_clear_error():
    """An empty key must not reach the network."""
    client = _client("groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b")
    client.settings = client.settings.model_copy(
        update={"llm_api_key": "", "llm_api_key_fallback": "", "llm_provider": "groq"}
    )

    with patch.object(httpx.AsyncClient, "post", AsyncMock()) as mocked:
        with pytest.raises(ServiceUnavailableError) as exc:
            await client.generate("hello")

    assert "LLM_API_KEY" in str(exc.value)
    mocked.assert_not_called()


@pytest.mark.asyncio
async def test_provider_http_error_is_reported_with_the_status():
    """A provider failure must surface the status, not a silent fallback."""
    client = _client("groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b")

    async def fake_post(self, url, **kwargs):
        return _mock_response(429, {"error": {"message": "rate limit"}})

    with patch.object(httpx.AsyncClient, "post", fake_post):
        with pytest.raises(ServiceUnavailableError) as exc:
            await client.generate("hello")

    assert "429" in str(exc.value)


@pytest.mark.asyncio
async def test_empty_choices_raise_instead_of_returning_blank_text():
    """A 200 with no usable content must not yield an empty string."""
    client = _client("groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b")

    async def fake_post(self, url, **kwargs):
        return _mock_response(200, {"choices": [{"message": {"content": "  "}}]})

    with patch.object(httpx.AsyncClient, "post", fake_post):
        with pytest.raises(ServiceUnavailableError):
            await client.generate("hello")
