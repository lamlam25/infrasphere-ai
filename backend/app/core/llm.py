"""
Real-world LLM Client: Supports Google Gemini and OpenAI.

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
        api_key = self.settings.llm_api_key
        provider = self.settings.llm_provider

        # 1. Gemini Direct Integration
        #
        # The condition is fully parenthesised on purpose. The previous form
        # mixed `and` and `or` without brackets, so `provider == "gemini"`
        # selected this branch even when no API key was configured — which
        # produced a confusing provider error instead of a clear
        # "not configured" message.
        is_gemini_provider = provider == "gemini"
        gemini_base_url = "generativelanguage.googleapis.com" in (
            self.settings.llm_base_url or ""
        )
        if is_gemini_provider or gemini_base_url:
            try:
                if not api_key:
                    raise ServiceUnavailableError(
                        f"LLM provider '{provider}' is selected but LLM_API_KEY is empty. "
                        "Set the API key before calling the provider."
                    )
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

        # 2. Standard OpenAI Integration
        if provider == "openai" and api_key.startswith("sk-"):
            try:
                url = "https://api.openai.com/v1/chat/completions"
                messages = []
                if system_instruction:
                    messages.append({"role": "system", "content": system_instruction})
                messages.append({"role": "user", "content": prompt})

                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                }
                payload = {
                    "model": self.settings.llm_model or "gpt-4o-mini",
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                }

                async with httpx.AsyncClient(timeout=30.0) as client:
                    res = await client.post(url, headers=headers, json=payload)
                    if res.status_code == 200:
                        data = res.json()
                        return data["choices"][0]["message"]["content"].strip()
            except Exception as e:
                logger.error(f"OpenAI invocation error: {e}")
                raise ServiceUnavailableError(
                    f"OpenAI request failed: {e}. "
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
