"""
Real-world LLM Client: Supports Google Gemini, Groq, and OpenAI.

Provider failures raise ServiceUnavailableError instead of returning a
canned response, so a caller can never mistake a fabricated answer for a
real model output.
"""
from __future__ import annotations

import logging
from typing import Optional, Dict, Any, List
import httpx

from app.config import get_settings
from app.core.exceptions import ServiceUnavailableError

logger = logging.getLogger("infrasphere.llm")

# Providers that speak the OpenAI chat-completions dialect. `groq` and
# `openai_compatible` both use a configurable base URL.
OPENAI_COMPATIBLE_PROVIDERS = ("groq", "openai_compatible", "openai")

# Default endpoint per vendor-specific provider.
PROVIDER_DEFAULT_BASE_URLS = {
    "groq": "https://api.groq.com/openai/v1",
    "openai": "https://api.openai.com/v1",
}


def resolve_openai_compatible_base_url(
    provider: str, base_url: Optional[str] = None
) -> str:
    """Return the chat-completions base URL for an OpenAI-compatible provider.

    A vendor-specific provider ("groq", "openai") always uses its own
    endpoint. Only the generic "openai_compatible" provider honours a custom
    base URL, because that provider exists precisely to target an arbitrary
    compatible endpoint. Without this rule a stale base URL left in the
    environment would silently send a provider's traffic to another vendor.
    """
    provider = (provider or "").strip().lower()
    if provider == "openai_compatible":
        configured = (base_url or "").rstrip("/")
        if configured:
            return configured
    default = PROVIDER_DEFAULT_BASE_URLS.get(provider)
    if default:
        return default
    return (base_url or "").rstrip("/") or "https://api.openai.com/v1"


class _KeyUnusableError(ServiceUnavailableError):
    """The key is rate limited (429) or rejected (401/403); another key may work."""


class LLMClient:
    def __init__(self):
        self.settings = get_settings()

    async def generate(
        self,
        prompt: str,
        system_instruction: Optional[str] = None,
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> str:
        """Call the provider, moving to the fallback key if the main one is unusable."""
        keys = self.settings.llm_api_keys or [""]
        for index, key in enumerate(keys):
            try:
                return await self._generate_with_key(
                    key, prompt, system_instruction, temperature, max_tokens
                )
            except _KeyUnusableError as exc:
                if index + 1 == len(keys):
                    raise
                logger.warning("LLM key %d unusable (%s); trying the fallback key.", index + 1, exc)
        raise ServiceUnavailableError("No LLM key could be used.")

    async def _generate_with_key(
        self,
        api_key: str,
        prompt: str,
        system_instruction: Optional[str],
        temperature: float,
        max_tokens: int,
    ) -> str:
        provider = self.settings.llm_provider

        # A provider without a key can never succeed. This check is provider
        # independent and runs before any branch, so no request is attempted
        # with an empty credential.
        if not api_key:
            raise ServiceUnavailableError(
                f"LLM provider '{provider}' is selected but LLM_API_KEY is empty. "
                "Set the API key before calling the provider."
            )

        # 1. Gemini Direct Integration
        #
        # The Gemini branch runs when the provider is explicitly "gemini", or
        # when an OpenAI-compatible provider has been pointed at Google's
        # OpenAI-compatible endpoint. A named provider such as "groq" always
        # wins: routing it to Gemini would send traffic to the wrong vendor.
        is_gemini_provider = provider == "gemini"
        base_url = (self.settings.llm_base_url or "")
        # Only the generic "openai_compatible" provider inherits a Gemini
        # base URL. A vendor-specific provider ("groq", "openai") always uses
        # its own endpoint, so a stale Gemini URL cannot hijack it.
        gemini_base_url = (
            provider == "openai_compatible"
            and "generativelanguage.googleapis.com" in base_url
        )
        if is_gemini_provider or gemini_base_url:
            try:
                model_name = self.settings.llm_model or "gemini-flash-latest"
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"

                parts = []
                if system_instruction:
                    parts.append({"text": f"SYSTEM INSTRUCTION: {system_instruction}\n\n"})
                parts.append({"text": prompt})

                payload = {
                    "contents": [{"parts": parts}],
                    "generationConfig": {
                        "temperature": temperature,
                        "maxOutputTokens": max_tokens,
                    },
                }

                async with httpx.AsyncClient(timeout=30.0) as client:
                    res = await client.post(url, json=payload)
                    if res.status_code == 200:
                        data = res.json()
                        candidates = data.get("candidates", [])
                        if candidates:
                            parts_out = candidates[0].get("content", {}).get("parts", [])
                            if parts_out:
                                return parts_out[0].get("text", "").strip()
                    logger.warning(f"Gemini API returned status {res.status_code}: {res.text[:200]}")
            except Exception as e:
                logger.error(f"Gemini API invocation error: {e}")
                raise ServiceUnavailableError(
                    f"Gemini request failed: {e}. "
                    "Check LLM_API_KEY, LLM_MODEL, and provider availability."
                ) from e

        # 2. OpenAI-compatible chat completions.
        #
        # This covers OpenAI itself, Groq, and any other compatible endpoint.
        # The provider is selected by name rather than by sniffing the key
        # prefix, because Groq keys start with `gsk_` and would be rejected by
        # an `sk-` check.
        if provider in OPENAI_COMPATIBLE_PROVIDERS:
            try:
                base_url = resolve_openai_compatible_base_url(
                    provider, self.settings.llm_base_url
                )
                url = f"{base_url}/chat/completions"
                messages = []
                if system_instruction:
                    messages.append({"role": "system", "content": system_instruction})
                messages.append({"role": "user", "content": prompt})

                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                }
                payload = {
                    "model": self.settings.llm_model or "llama-3.3-70b-versatile",
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                }

                async with httpx.AsyncClient(timeout=30.0) as client:
                    res = await client.post(url, headers=headers, json=payload)
                    if res.status_code == 200:
                        data = res.json()
                        choices = data.get("choices") or []
                        if choices:
                            content = (
                                choices[0].get("message", {}).get("content") or ""
                            ).strip()
                            if content:
                                return content
                        logger.warning(
                            "OpenAI-compatible API returned no usable content."
                        )
                    else:
                        logger.warning(
                            f"{provider} API returned status {res.status_code}: "
                            f"{res.text[:200]}"
                        )
                        error = (
                            _KeyUnusableError
                            if res.status_code in (401, 403, 429)
                            else ServiceUnavailableError
                        )
                        raise error(
                            f"{provider} request failed with HTTP "
                            f"{res.status_code}. Check LLM_API_KEY, LLM_MODEL "
                            "and the provider quota."
                        )
            except ServiceUnavailableError:
                raise
            except Exception as e:
                logger.error(f"{provider} invocation error: {e}")
                raise ServiceUnavailableError(
                    f"{provider} request failed: {e}. "
                    "Check LLM_API_KEY, LLM_MODEL, and provider availability."
                ) from e

        # 3. No usable provider response.
        #
        # A provider failure is surfaced as an error instead of being masked by
        # a canned sentence. Returning placeholder analysis would let the
        # pipeline present a fabricated result as a real model output.
        raise ServiceUnavailableError(
            f"LLM provider '{provider}' did not return a usable response. "
            "Check the configured API key, model name, and provider availability."
        )


llm_client = LLMClient()
