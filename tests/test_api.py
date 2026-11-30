from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app import main
from app.config import Settings
from app.llm.base import ProviderError


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "llm_provider": "mock"}


def test_create_list_and_get_lesson(client, lesson):
    assert set(lesson) == {"id", "topic", "grade", "language", "title", "chunks", "created_at"}
    assert lesson["topic"] == "Phân số"
    assert lesson["grade"] == "6"
    assert lesson["language"] == "vi"
    assert len(lesson["chunks"]) >= 5
    assert client.get("/api/lessons").json() == [lesson]
    assert client.get(f"/api/lessons/{lesson['id']}").json() == lesson
    assert client.get("/api/lessons/999").status_code == 404


def test_create_session(client, session_id):
    assert UUID(session_id).version == 4
    assert client.post("/api/sessions", json={"lesson_id": 999}).status_code == 404
    assert client.post("/api/sessions", json={}).status_code == 422


@pytest.mark.parametrize("body", [{}, {"topic": " "}, {"topic": "Bài", "duration_minutes": 0}])
def test_lesson_request_validation(client, body):
    assert client.post("/api/lessons", json=body).status_code == 422


def test_provider_failure_returns_clear_error(client, monkeypatch):
    async def fail(*args):
        raise ProviderError("Không thể kết nối Ollama.")

    monkeypatch.setattr(client.app.state.provider, "generate_lesson", fail)
    response = client.post("/api/lessons", json={"topic": "Hệ Mặt Trời"})
    assert response.status_code == 502
    assert response.json() == {"detail": "Không thể kết nối Ollama."}
    assert client.get("/api/lessons").json() == []


def test_placeholder_and_frontend_static_mount(tmp_path, monkeypatch):
    frontend = tmp_path / "test-frontend"
    monkeypatch.setattr(main, "FRONTEND_DIR", frontend)
    settings = Settings(_env_file=None, llm_provider="mock", database_url="sqlite://")
    with TestClient(main.create_app(settings)) as client:
        response = client.get("/")
        assert response.status_code == 200
        assert "Backend đang chạy" in response.text
        assert client.get("/missing.css").status_code == 404
        frontend.mkdir()
        (frontend / "index.html").write_text("<h1>Lớp học</h1>", encoding="utf-8")
        (frontend / "styles.css").write_text("h1 { color: teal; }", encoding="utf-8")
        assert client.get("/").text == "<h1>Lớp học</h1>"
        assert client.get("/styles.css").text == "h1 { color: teal; }"
        assert client.get("/api/health").status_code == 200
