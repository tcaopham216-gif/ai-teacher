from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session

from ..db import get_db
from ..models import Lesson, StudySession

router = APIRouter(prefix="/api/sessions")


class SessionRequest(BaseModel):
    lesson_id: int


@router.post("")
def create_session(body: SessionRequest, db: Session = Depends(get_db)) -> dict[str, str]:
    if db.get(Lesson, body.lesson_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài giảng.")
    session_id = str(uuid4())
    db.add(StudySession(id=session_id, lesson_id=body.lesson_id))
    db.commit()
    return {"session_id": session_id}
