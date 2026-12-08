"""Application configuration using pydantic-settings."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # App
    app_name: str = "InfraSphere AI"
    app_env: Literal["development", "staging", "production"] = "development"
    api_prefix: str = "/api/v1"
    version: str = "1.0.0"

    @field_validator("app_env", mode="before")
    @classmethod
    def default_to_production_when_unset(cls, v: str | None) -> str:
        """Default APP_ENV to production when it is not configured.

        On a managed host the environment variable is the only source of
        truth, and a missing value previously left the app reporting
        "development" — which reads as an insecure deployment in the health
        endpoint. A local developer still gets "development" because their
        .env sets APP_ENV explicitly.
        """
        import os

        is_managed_host = bool(
            os.environ.get("RENDER") or os.environ.get("DYNO")
        )

        # On a managed host the real environment variable wins over any .env
        # file deployed alongside the code. The .env in this repo is a local
        # development file and must not decide the environment of a
        # production deployment.
        if is_managed_host:
            env_value = os.environ.get("APP_ENV", "").strip().lower()
            if env_value in ("development", "staging", "production"):
                return env_value
            return "production"

        if v is None or not str(v).strip():
            return "development"
        return str(v).strip().lower()

    # Database
    database_url: str = "sqlite+aiosqlite:///./data/infrasphere.db"

    # Security
    jwt_secret: str = Field(..., min_length=32)
    access_token_expire_minutes: int = 60
    algorithm: str = "HS256"

    # LLM
    llm_provider: Literal[
        "mock", "openai", "openai_compatible", "gemini", "groq"
    ] = "mock"
    llm_api_key: str = ""
    # Used when the main key is rate limited (429) or rejected (401/403).
    llm_api_key_fallback: str = ""
    llm_base_url: str = ""
    llm_model: str = ""

    @property
    def llm_api_keys(self) -> list[str]:
        """The configured keys in the order they are tried."""
        keys = [self.llm_api_key, self.llm_api_key_fallback]
        return [k.strip() for i, k in enumerate(keys) if k and k.strip() and k not in keys[:i]]

    # Embeddings
    embedding_provider: Literal["mock", "sentence_transformers"] = "mock"
    embedding_model: str = "all-MiniLM-L6-v2"

    # Storage
    vector_storage_path: str = "./data/qdrant"
    upload_dir: str = "./data/uploads"
    max_upload_size_mb: int = 10

    # External integrations
    ffwc_enabled: bool = False
    ffwc_api_base_url: str = ""
    ffwc_api_key: str = ""
    osm_enabled: bool = False
    # Real data from Open-Meteo (river discharge, rainfall) and GDACS alerts.
    # Off by default so tests and offline runs never call the network.
    live_feeds_enabled: bool = False
    live_feeds_interval_minutes: int = 180

    # Agent limits
    max_agent_steps: int = 8
    max_agent_retries: int = 2
    max_agent_duration_seconds: int = 120
    max_parallel_agents: int = 3

    # Demo / seed
    enable_demo_data: bool = True
    enable_synthetic_incidents: bool = True

    @field_validator("database_url", mode="before")
    @classmethod
    def ensure_async_sqlite(cls, v: str) -> str:
        # Allow sqlite:// shorthand and upgrade to async driver
        if v.startswith("sqlite:///") and not v.startswith("sqlite+aiosqlite"):
            return v.replace("sqlite:///", "sqlite+aiosqlite:///", 1)
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
