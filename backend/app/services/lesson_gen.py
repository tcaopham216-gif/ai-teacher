from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from ..llm.base import LLMProvider, ProviderError
from ..models import Lesson

NonEmptyText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class LessonRequest(BaseModel):
    topic: NonEmptyText
    grade: str | None = None
    duration_minutes: int = Field(default=10, gt=0)
    language: NonEmptyText = "vi"


async def generate_lesson(provider: LLMProvider, request: LessonRequest) -> Lesson:
    title, chunks = await provider.generate_lesson(
        request.topic, request.grade, request.duration_minutes, request.language,
    )
    if (
        not isinstance(title, str) or not title.strip()
        or not isinstance(chunks, list) or len(chunks) < 5
        or any(not isinstance(chunk, str) or not chunk.strip() for chunk in chunks)
    ):
        raise ProviderError("Bài giảng cần có tiêu đề và ít nhất 5 đoạn có nội dung.")
    return Lesson(
        topic=request.topic, grade=request.grade, language=request.language,
        title=title.strip(), chunks=[chunk.strip() for chunk in chunks],
    )
