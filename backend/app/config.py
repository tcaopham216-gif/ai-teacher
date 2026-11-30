from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    llm_provider: Literal["mock", "ollama", "openai"] = "mock"
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "qwen2.5:7b"
    openai_api_key: SecretStr = SecretStr("")
    openai_base_url: str = ""
    openai_model: str = ""
    attention_distracted_seconds: float = Field(default=8, ge=0, allow_inf_nan=False)
    attention_reminder_cooldown: float = Field(default=30, ge=0, allow_inf_nan=False)
    database_url: str = "sqlite:///data/ai_teacher.db"
    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
