import asyncio

import pytest
from fastapi import WebSocketDisconnect
from sqlmodel import Session, select

from app import ws as ws_module
from app.llm.base import ProviderError
from app.models import SessionLog, StudySession


def receive_state(socket, expected, index, total):
    assert socket.receive_json() == {
        "type": "state", "state": expected, "index": index, "total": total,
    }


def receive_chunk(socket, lesson, index):
    total = len(lesson["chunks"])
    receive_state(socket, "LECTURING", index, total)
    assert socket.receive_json() == {
        "type": "lecture_chunk", "index": index, "total": total, "text": lesson["chunks"][index],
    }


def receive_answer_and_check(socket, index, total):
    answer = socket.receive_json()
    assert set(answer) == {"type", "text"} and answer["type"] == "answer" and answer["text"]
    receive_state(socket, "CHECKING", index, total)
    check = socket.receive_json()
    assert set(check) == {"type", "text"} and check["type"] == "check" and check["text"]
    return answer["text"]


def test_websocket_lecture_end_to_end(client, lesson, session_id):
    total = len(lesson["chunks"])
    question = "Vì sao cần một ví dụ?"
    with client.websocket_connect(f"/ws/sessions/{session_id}") as socket:
        socket.send_json({"type": "start"})
        receive_chunk(socket, lesson, 0)
        socket.send_json({"type": "chunk_done", "index": 0})
        receive_chunk(socket, lesson, 1)
        socket.send_json({"type": "question", "text": question})
        receive_state(socket, "ANSWERING", 1, total)
        answer = receive_answer_and_check(socket, 1, total)
        socket.send_json({"type": "chunk_done", "index": 1})
        socket.send_json({"type": "understood", "value": True})
        receive_chunk(socket, lesson, 1)
        for index in range(1, total - 1):
            socket.send_json({"type": "chunk_done", "index": index})
            receive_chunk(socket, lesson, index + 1)
        socket.send_json({"type": "chunk_done", "index": total - 1})
        receive_state(socket, "FINISHED", total - 1, total)
        end = socket.receive_json()
        assert set(end) == {"type", "text"} and end["type"] == "lecture_end" and end["text"]

    with Session(client.app.state.engine) as db:
        logs = db.exec(select(SessionLog).where(SessionLog.session_id == session_id).order_by(SessionLog.id)).all()
        assert [(log.event, log.text) for log in logs] == [("question", question), ("answer", answer)]
        assert db.get(StudySession, session_id).finished_at is not None


def test_websocket_attention_pause_and_protocol_validation(client, lesson, session_id, monkeypatch):
    times = iter([10, 18, 48, 56])
    monkeypatch.setattr(ws_module, "monotonic", lambda: next(times))
    total = len(lesson["chunks"])
    with client.websocket_connect(f"/ws/sessions/{session_id}") as socket:
        socket.send_text("{")
        assert socket.receive_json()["type"] == "error"
        socket.send_json({"type": "attention", "state": "absent", "score": 2})
        assert socket.receive_json()["type"] == "error"
        socket.send_json({"type": "start"})
        receive_chunk(socket, lesson, 0)
        socket.send_json({"type": "attention", "state": "distracted", "score": 0.2})
        socket.send_json({"type": "attention", "state": "absent", "score": 0})
        reminder = socket.receive_json()
        assert set(reminder) == {"type", "text", "reason"}
        assert reminder["type"] == "reminder" and reminder["reason"] == "absent"
        socket.send_json({"type": "pause"})
        receive_state(socket, "PAUSED", 0, total)
        socket.send_json({"type": "attention", "state": "absent", "score": 0})
        socket.send_json({"type": "attention", "state": "absent", "score": 0})
        socket.send_json({"type": "resume"})
        receive_chunk(socket, lesson, 0)

    with Session(client.app.state.engine) as db:
        session = db.get(StudySession, session_id)
        assert (session.focused_count, session.distracted_count, session.absent_count) == (0, 1, 3)
        assert session.attention_score_sum == 0.2
        logs = db.exec(select(SessionLog).where(SessionLog.session_id == session_id)).all()
        assert [(log.event, log.text) for log in logs] == [("reminder", reminder["text"])]


def test_websocket_rejects_unknown_session(client):
    with client.websocket_connect("/ws/sessions/unknown") as socket:
        assert socket.receive_json() == {"type": "error", "message": "Không tìm thấy phiên học."}
        with pytest.raises(WebSocketDisconnect) as exc:
            socket.receive_json()
        assert exc.value.code == 1008


def test_websocket_answer_failure_returns_to_interrupted_chunk(client, lesson, session_id, monkeypatch):
    async def fail(*args, **kwargs):
        raise ProviderError("Không thể kết nối Ollama.")

    monkeypatch.setattr(client.app.state.provider, "answer", fail)
    with client.websocket_connect(f"/ws/sessions/{session_id}") as socket:
        socket.send_json({"type": "start"})
        receive_chunk(socket, lesson, 0)
        socket.send_json({"type": "question", "text": "Vì sao?"})
        receive_state(socket, "ANSWERING", 0, len(lesson["chunks"]))
        assert socket.receive_json() == {"type": "error", "message": "Không thể kết nối Ollama."}
        receive_chunk(socket, lesson, 0)


def test_websocket_can_pause_while_provider_is_answering(client, lesson, session_id, monkeypatch):
    async def delayed_answer(*args, **kwargs):
        await gate.wait()
        return "Giải thích"

    monkeypatch.setattr(client.app.state.provider, "answer", delayed_answer)
    total = len(lesson["chunks"])
    with client.websocket_connect(f"/ws/sessions/{session_id}") as socket:
        gate = client.portal.call(asyncio.Event)
        socket.send_json({"type": "start"})
        receive_chunk(socket, lesson, 0)
        socket.send_json({"type": "question", "text": "Vì sao?"})
        receive_state(socket, "ANSWERING", 0, total)
        socket.send_json({"type": "pause"})
        receive_state(socket, "PAUSED", 0, total)
        socket.send_json({"type": "resume"})
        receive_state(socket, "ANSWERING", 0, total)
        client.portal.call(gate.set)
        assert receive_answer_and_check(socket, 0, total) == "Giải thích"
