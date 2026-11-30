from .base import LLMProvider


class MockProvider(LLMProvider):
    async def generate_lesson(
        self, topic: str, grade: str | None, duration_minutes: int, language: str,
    ) -> tuple[str, list[str]]:
        return f"Bài giảng mẫu: {topic}", [
            f"Hôm nay chúng ta sẽ luyện cách tự học qua chủ đề {topic}. "
            "Trước hết, em hãy nói một điều mình đã biết về chủ đề này.",
            "Hãy chia chủ đề thành các câu hỏi nhỏ để dễ tìm hiểu. "
            "Em có thể bắt đầu với câu hỏi khái niệm này nghĩa là gì và gặp ở đâu.",
            "Khi gặp một khái niệm mới, em hãy tìm một ví dụ quen thuộc. "
            "Sau đó, em giải thích ví dụ đó bằng lời của mình.",
            "Bây giờ em hãy thử viết một câu hỏi và trả lời mà không xem lại ghi chú. "
            "Nếu chưa trả lời được, em quay lại đúng phần còn vướng và thử lần nữa.",
            "Cuối bài, em hãy tóm tắt một ý chính và một ví dụ. "
            "Em có thể ghi lại câu hỏi còn bỏ ngỏ để ôn trong buổi sau.",
        ]

    async def answer(
        self, question: str, lesson_context: str, screen_context: str | None = None,
        simpler: bool = False,
    ) -> str:
        if simpler:
            return "Mình thử từng bước nhé. Em chọn một ví dụ quen thuộc và kể lại điều em thấy trong ví dụ đó."
        return (
            f"Cô đã nhận câu hỏi của em: {question} "
            "Trong bài giảng mẫu, mình thử chia câu hỏi thành từng ý rồi chọn một ví dụ để kiểm tra."
        )
