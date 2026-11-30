from .base import HTTPProvider, ProviderError, answer_prompt, lesson_prompt, parse_lesson


class OpenAICompatibleProvider(HTTPProvider):
    name = "OpenAI-compatible"

    def __init__(self, base_url: str, api_key: str, model: str):
        self.url = (base_url or "https://api.openai.com/v1").rstrip("/") + "/chat/completions"
        self.api_key = api_key
        self.model = model

    async def _chat(self, prompt: str) -> str:
        if not self.api_key or not self.model:
            raise ProviderError("Hãy cấu hình OPENAI_API_KEY và OPENAI_MODEL.")
        response = await self._post(
            self.url,
            {"model": self.model, "messages": [{"role": "user", "content": prompt}]},
            {"Authorization": f"Bearer {self.api_key}"},
        )
        try:
            content = response["choices"][0]["message"]["content"]
        except (IndexError, KeyError, TypeError) as exc:
            raise ProviderError("OpenAI-compatible trả về phản hồi sai định dạng.") from exc
        return self._require_text(content)

    async def generate_lesson(
        self, topic: str, grade: str | None, duration_minutes: int, language: str,
    ) -> tuple[str, list[str]]:
        return parse_lesson(await self._chat(lesson_prompt(topic, grade, duration_minutes, language)))

    async def answer(
        self, question: str, lesson_context: str, screen_context: str | None = None,
        simpler: bool = False,
    ) -> str:
        return await self._chat(answer_prompt(question, lesson_context, screen_context, simpler))
