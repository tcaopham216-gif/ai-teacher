import asyncio
from time import monotonic
from typing import Annotated, Literal

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, StrictBool, TypeAdapter, ValidationError
from sqlalchemy.engine import Engine
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from .core.attention import AttentionState
from .core.lecture_fsm import LectureSession
from .llm.base import ProviderError
from .models import Lesson, SessionLog, StudySession, utc_now
from .services.lesson_gen import NonEmptyText

router = APIRouter()


class Command(BaseModel):
    type: Literal["start", "pause", "resume"]


class ChunkDone(BaseModel):
    type: Literal["chunk_done"]
    index: int = Field(ge=0, strict=True)


class Question(BaseModel):
    type: Literal["question"] = "question"
    text: NonEmptyText
    screen_context: str | None = None


class Understood(BaseModel):
    type: Literal["understood"]
    value: StrictBool


class Attention(BaseModel):
    type: Literal["attention"]
    state: AttentionState
    score: float = Field(ge=0, le=1, strict=True)


ClientEvent = TypeAdapter(
    Annotated[Command | ChunkDone | Question | Understood | Attention, Field(discriminator="type")]
)


def load_session_lesson(engine: Engine, session_id: str) -> Lesson | None:
    with Session(engine) as db:
        session = db.get(StudySession, session_id)
        return db.get(Lesson, session.lesson_id) if session else None


def record_activity(
    engine: Engine, session_id: str, messages: list[dict],
    question: Question | None = None, attention: Attention | None = None,
) -> None:
    logs = [
        (message["type"], message["text"])
        for message in messages
        if message["type"] in ("answer", "reminder")
    ]
    if question:
        logs.append(("question", question.text))
    finished = any(message["type"] == "lecture_end" for message in messages)
    if not (logs or attention or finished):
        return

    with Session(engine) as db:
        for event, text in logs:
            db.add(SessionLog(session_id=session_id, event=event, text=text))
        if attention or finished:
            session = db.get(StudySession, session_id)
            if attention:
                count_field = f"{attention.state}_count"
                setattr(session, count_field, getattr(session, count_field) + 1)
                session.attention_score_sum += attention.score
            if finished:
                session.finished_at = utc_now()
        db.commit()


async def run_lecture(websocket: WebSocket, session_id: str, lesson: Lesson) -> None:
    app = websocket.app.state
    lecture = LectureSession(
        lesson.chunks, app.settings.attention_distracted_seconds,
        app.settings.attention_reminder_cooldown,
    )
    receiving = asyncio.create_task(websocket.receive())
    answering: asyncio.Task[str] | None = None
    pending_question: Question | None = None
    simpler = False
    try:
        while True:
            tasks = [receiving, answering] if answering else [receiving]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            if answering is not None and answering in done:
                assert pending_question is not None
                try:
                    text = answering.result()
                except ProviderError as exc:
                    messages = [{"type": "error", "message": str(exc)}] + lecture.answer_failed()
                else:
                    messages = lecture.answer_ready(
                        text, pending_question.text, pending_question.screen_context, simpler=simpler,
                    )
                    await run_in_threadpool(
                        record_activity, app.engine, session_id, [{"type": "answer", "text": text}],
                    )
                answering = None
                pending_question = None
                for message in messages:
                    await websocket.send_json(message)

            if receiving not in done:
                continue
            received = receiving.result()
            if received["type"] == "websocket.disconnect":
                return
            receiving = asyncio.create_task(websocket.receive())
            try:
                event = ClientEvent.validate_json(received.get("text") or "")
            except ValidationError:
                await websocket.send_json({"type": "error", "message": "Thông điệp WebSocket không hợp lệ."})
                continue

            new_question = None
            attention = None
            match event.type:
                case "start":
                    messages = lecture.start()
                case "chunk_done":
                    messages = lecture.chunk_done(event.index)
                case "question":
                    messages = lecture.question()
                    if messages:
                        new_question = pending_question = event
                        simpler = False
                case "understood":
                    messages = lecture.understood(event.value)
                    if messages and messages[0]["state"] == "ANSWERING":
                        pending_question = Question(text=lecture.question_text, screen_context=lecture.screen_context)
                        simpler = True
                case "pause":
                    messages = lecture.pause()
                case "resume":
                    messages = lecture.resume()
                case "attention":
                    messages = lecture.attention(event.state, monotonic())
                    attention = event

            # An answer is logged when the provider finishes, even if it is shown after a pause.
            activity = [message for message in messages if message["type"] != "answer"]
            await run_in_threadpool(record_activity, app.engine, session_id, activity, new_question, attention)
            for message in messages:
                await websocket.send_json(message)

            if pending_question is not None and answering is None:
                context = (
                    f"{lesson.title} ({lesson.language}). "
                    f"Đoạn đang học: {lecture.chunks[lecture.current_index]}"
                )
                answering = asyncio.create_task(app.provider.answer(
                    pending_question.text, context, pending_question.screen_context, simpler=simpler,
                ))
    finally:
        tasks = [receiving, answering] if answering else [receiving]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@router.websocket("/ws/sessions/{session_id}")
async def session_socket(websocket: WebSocket, session_id: str) -> None:
    app = websocket.app.state
    await websocket.accept()
    lesson = await run_in_threadpool(load_session_lesson, app.engine, session_id)
    if lesson is None or session_id in app.active_sessions:
        message = "Không tìm thấy phiên học." if lesson is None else "Phiên học đang mở ở một kết nối khác."
        await websocket.send_json({"type": "error", "message": message})
        await websocket.close(code=1008)
        return

    app.active_sessions.add(session_id)
    try:
        await run_lecture(websocket, session_id, lesson)
    except WebSocketDisconnect:
        pass
    finally:
        app.active_sessions.discard(session_id)
