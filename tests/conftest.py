import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def client(tmp_path):
    settings = Settings(
        _env_file=None, llm_provider="mock",
        database_url=f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        attention_distracted_seconds=8, attention_reminder_cooldown=30,
    )
    with TestClient(create_app(settings)) as test_client:
        yield test_client


@pytest.fixture
def lesson(client):
    response = client.post("/api/lessons", json={"topic": "Phân số", "grade": "6"})
    assert response.status_code == 200
    return response.json()


@pytest.fixture
def session_id(client, lesson):
    response = client.post("/api/sessions", json={"lesson_id": lesson["id"]})
    assert response.status_code == 200
    return response.json()["session_id"]
