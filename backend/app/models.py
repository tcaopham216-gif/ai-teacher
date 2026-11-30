from datetime import UTC, datetime

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


def utc_now() -> datetime:
    return datetime.now(UTC)


class Lesson(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    topic: str
    grade: str | None = None
    language: str = "vi"
    title: str
    chunks: list[str] = Field(sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=utc_now)


class StudySession(SQLModel, table=True):
    id: str = Field(primary_key=True)
    lesson_id: int = Field(foreign_key="lesson.id")
    created_at: datetime = Field(default_factory=utc_now)
    finished_at: datetime | None = None
    focused_count: int = 0
    distracted_count: int = 0
    absent_count: int = 0
    attention_score_sum: float = 0


class SessionLog(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    session_id: str = Field(foreign_key="studysession.id", index=True)
    event: str
    text: str
    created_at: datetime = Field(default_factory=utc_now)
