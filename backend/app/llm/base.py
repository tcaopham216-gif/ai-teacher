import json
from abc import ABC, abstractmethod

import httpx


class ProviderError(Exception):
    """An error with a message suitable for the API client."""


class LLMProvider(ABC):
    @abstractmethod
    async def generate_lesson(
        self, topic: str, grade: str | None, duration_minutes: int, language: str,
    ) -> tuple[str, list[str]]:
        ...

    @abstractmethod
    async def answer(
        self, question: str, lesson_context: str, screen_context: str | None = None,
        simpler: bool = False,
    ) -> str:
        ...


def lesson_prompt(topic: str, grade: str | None, duration_minutes: int, language: str) -> str:
    return (
        f"Soạn bài giảng về {topic!r}, lớp {grade or 'không chỉ định'}, "
        f"thời lượng {duration_minutes} phút, ngôn ngữ {language}. "
        'Chỉ trả JSON có dạng {"title": "tiêu đề", "chunks": ["đoạn 1", "đoạn 2"]}. '
        "Bài giảng cần ít nhất 5 đoạn, mỗi đoạn 2–5 câu."
    )


def answer_prompt(
    question: str, lesson_context: str, screen_context: str | None, simpler: bool,
) -> str:
    prompt = (
        "Trả lời ngắn gọn bằng ngôn ngữ của bài giảng.\n"
        f"Nội dung bài giảng: {lesson_context}\nCâu hỏi của học sinh: {question}"
    )
    if screen_context:
        prompt += f"\nNgữ cảnh màn hình: {screen_context}"
    if simpler:
        prompt += "\nGiải thích lại bằng từ đơn giản hơn và một ví dụ cụ thể."
    return prompt


def parse_lesson(text: str) -> tuple[str, list[str]]:
    text = text.strip()
    if text.startswith("```") and text.endswith("```"):
        text = text.partition("\n")[2][:-3]
    try:
        lesson = json.loads(text)
        return lesson["title"], lesson["chunks"]
    except (ValueError, KeyError, TypeError) as exc:
        raise ProviderError("Nhà cung cấp trả về bài giảng sai định dạng JSON.") from exc


class HTTPProvider(LLMProvider):
    name: str

    async def _post(self, url: str, payload: dict, headers: dict | None = None) -> dict:
        try:
            async with httpx.AsyncClient(timeout=90) as client:
                response = await client.post(url, json=payload, headers=headers)
                response.raise_for_status()
                return response.json()
        except httpx.HTTPStatusError as exc:
            raise ProviderError(f"{self.name} trả về lỗi HTTP {exc.response.status_code}.") from exc
        except httpx.TimeoutException as exc:
            raise ProviderError(f"{self.name} phản hồi quá thời gian chờ.") from exc
        except (httpx.RequestError, httpx.InvalidURL) as exc:
            raise ProviderError(f"Không thể kết nối {self.name}. Hãy kiểm tra URL và kết nối.") from exc
        except ValueError as exc:
            raise ProviderError(f"{self.name} trả về phản hồi sai định dạng.") from exc

    def _require_text(self, value: object) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ProviderError(f"{self.name} trả về nội dung trống hoặc sai định dạng.")
        return value.strip()
