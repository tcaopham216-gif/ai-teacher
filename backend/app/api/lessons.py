from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from ..db import get_db
from ..llm.base import ProviderError
from ..models import Lesson
from ..services.lesson_gen import LessonRequest, generate_lesson

router = APIRouter(prefix="/api/lessons")


def save_lesson(db: Session, lesson: Lesson) -> Lesson:
    db.add(lesson)
    db.commit()
    db.refresh(lesson)
    return lesson


@router.post("", response_model=Lesson)
async def create_lesson(body: LessonRequest, request: Request, db: Session = Depends(get_db)) -> Lesson:
    try:
        lesson = await generate_lesson(request.app.state.provider, body)
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return await run_in_threadpool(save_lesson, db, lesson)


@router.get("", response_model=list[Lesson])
def list_lessons(db: Session = Depends(get_db)) -> list[Lesson]:
    return list(db.exec(select(Lesson).order_by(Lesson.id.desc())).all())


@router.get("/{lesson_id}", response_model=Lesson)
def get_lesson(lesson_id: int, db: Session = Depends(get_db)) -> Lesson:
    lesson = db.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài giảng.")
    return lesson
