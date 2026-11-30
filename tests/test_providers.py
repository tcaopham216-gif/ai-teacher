import asyncio
import json
from functools import partial

import httpx
import pytest

from app.config import Settings
from app.llm import get_provider
from app.llm.base import ProviderError


@pytest.mark.parametrize(
    ("name", "path", "model"),
    [
        ("ollama", "/api/chat", "model-local"),
        ("openai", "/v1/chat/completions", "model-remote"),
    ],
)
def test_provider_lesson_and_simpler_answer(monkeypatch, name, path, model):
    chunks = ["Một ví dụ. Em thử giải thích nhé."] * 5
    lesson = json.dumps({"title": "Phân số", "chunks": chunks})
    requests = []

    def handle(request):
        assert request.url.path == path
        payload = json.loads(request.content)
        assert payload["model"] == model
        requests.append(payload["messages"][0]["content"])
        content = lesson if len(requests) == 1 else "Một lời giải thích."
        if name == "ollama":
            assert payload["stream"] is False
            if len(requests) == 1:
                assert payload["format"] == "json"
            return httpx.Response(200, json={"message": {"content": content}})

        assert request.headers["authorization"] == "Bearer test-placeholder"
        if len(requests) == 1:
            content = f"```json\n{content}\n```"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(httpx, "AsyncClient", partial(httpx.AsyncClient, transport=httpx.MockTransport(handle)))
    settings = Settings(
        _env_file=None, llm_provider=name,
        ollama_base_url="http://ollama.invalid", ollama_model="model-local",
        openai_base_url="https://llm.invalid/v1", openai_api_key="test-placeholder", openai_model="model-remote",
    )
    provider = get_provider(settings)
    assert asyncio.run(provider.generate_lesson("Phân số", "6", 10, "vi")) == ("Phân số", chunks)
    assert asyncio.run(provider.answer("Vì sao?", "Bài mẫu", "Ví dụ", simpler=True)) == "Một lời giải thích."
    assert "Phân số" in requests[0]
    assert all(text in requests[1] for text in ("Vì sao?", "Ví dụ", "đơn giản hơn"))


def test_provider_connection_failure_is_readable(monkeypatch):
    def unavailable(request):
        raise httpx.ConnectError("connection refused", request=request)

    transport = httpx.MockTransport(unavailable)
    monkeypatch.setattr(httpx, "AsyncClient", partial(httpx.AsyncClient, transport=transport))
    provider = get_provider(Settings(_env_file=None, llm_provider="ollama"))
    with pytest.raises(ProviderError, match="Không thể kết nối Ollama"):
        asyncio.run(provider.answer("Vì sao?", "Bài mẫu"))
