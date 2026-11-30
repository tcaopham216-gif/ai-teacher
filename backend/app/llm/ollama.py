from .base import HTTPProvider, ProviderError, answer_prompt, lesson_prompt, parse_lesson


class OllamaProvider(HTTPProvider):
    name = "Ollama"

    def __init__(self, base_url: str, model: str):
        self.url = base_url.rstrip("/") + "/api/chat"
        self.model = model

    async def _chat(self, prompt: str, *, as_json: bool = False) -> str:
        payload = {
            "model": self.model,
            "messages": [{"role": "user", "content": prompt}],
            "stream": False,
        }
        if as_json:
            payload["format"] = "json"
        response = await self._post(self.url, payload)
        try:
            content = response["message"]["content"]
        except (KeyError, TypeError) as exc:
            raise ProviderError("Ollama trả về phản hồi sai định dạng.") from exc
        return self._require_text(content)

    async def generate_lesson(
        self, topic: str, grade: str | None, duration_minutes: int, language: str,
    ) -> tuple[str, list[str]]:
        return parse_lesson(await self._chat(lesson_prompt(topic, grade, duration_minutes, language), as_json=True))

    async def answer(
        self, question: str, lesson_context: str, screen_context: str | None = None,
        simpler: bool = False,
    ) -> str:
        return await self._chat(answer_prompt(question, lesson_context, screen_context, simpler))
