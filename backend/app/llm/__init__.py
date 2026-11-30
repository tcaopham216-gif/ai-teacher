from ..config import Settings
from .base import LLMProvider
from .mock import MockProvider
from .ollama import OllamaProvider
from .openai_compat import OpenAICompatibleProvider


def get_provider(settings: Settings) -> LLMProvider:
    if settings.llm_provider == "ollama":
        return OllamaProvider(settings.ollama_base_url, settings.ollama_model)
    if settings.llm_provider == "openai":
        return OpenAICompatibleProvider(
            settings.openai_base_url, settings.openai_api_key.get_secret_value(), settings.openai_model,
        )
    return MockProvider()
