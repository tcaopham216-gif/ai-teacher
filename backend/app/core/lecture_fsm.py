from enum import StrEnum

from .attention import AttentionMonitor, AttentionState


class LectureState(StrEnum):
    IDLE = "IDLE"
    LECTURING = "LECTURING"
    ANSWERING = "ANSWERING"
    CHECKING = "CHECKING"
    PAUSED = "PAUSED"
    FINISHED = "FINISHED"


class LectureSession:
    def __init__(self, chunks: list[str], distracted_seconds: float = 8, cooldown: float = 30):
        if not chunks:
            raise ValueError("Bài giảng phải có ít nhất một đoạn.")
        self.chunks = tuple(chunks)
        self.state = LectureState.IDLE
        self.current_index = 0
        self.resume_index = 0
        self.retries = 0
        self.question_text = ""
        self.screen_context: str | None = None
        self.review_questions: list[str] = []
        self.attention_monitor = AttentionMonitor(distracted_seconds, cooldown)
        self._paused_from = LectureState.IDLE
        self._answering_from = LectureState.IDLE
        self._pending_answer: str | None = None

    def _state_message(self) -> dict:
        return {
            "type": "state", "state": self.state.value,
            "index": self.current_index, "total": len(self.chunks),
        }

    def _chunk(self) -> dict:
        return {
            "type": "lecture_chunk", "index": self.current_index,
            "total": len(self.chunks), "text": self.chunks[self.current_index],
        }

    @staticmethod
    def _check() -> dict:
        return {"type": "check", "text": "Em đã hiểu phần này chưa?"}

    def _continue_lecture(self) -> list[dict]:
        self.state = LectureState.LECTURING
        self.attention_monitor.reset_streak()
        return [self._state_message(), self._chunk()]

    def start(self) -> list[dict]:
        return self._continue_lecture() if self.state == LectureState.IDLE else []

    def chunk_done(self, index: int) -> list[dict]:
        if self.state != LectureState.LECTURING or index != self.current_index:
            return []
        if index + 1 < len(self.chunks):
            self.current_index += 1
            return [self._state_message(), self._chunk()]

        self.state = LectureState.FINISHED
        closing = "Bài giảng đến đây là kết thúc. Em hãy thử tự tóm tắt nội dung vừa học nhé."
        if self.review_questions:
            closing += " Các câu hỏi cần ôn lại: " + " · ".join(self.review_questions)
        return [self._state_message(), {"type": "lecture_end", "text": closing}]

    def _begin_answer(self) -> list[dict]:
        self._answering_from = self.state
        self.state = LectureState.ANSWERING
        return [self._state_message()]

    def question(self) -> list[dict]:
        if self.state not in (LectureState.LECTURING, LectureState.CHECKING):
            return []
        self.resume_index = self.current_index
        return self._begin_answer()

    def answer_ready(
        self, text: str, question: str, screen_context: str | None = None, *, simpler: bool = False,
    ) -> list[dict]:
        if not self._is_answering():
            return []
        self.question_text = question
        self.screen_context = screen_context
        self.retries = self.retries + 1 if simpler else 0
        if self.state == LectureState.PAUSED:
            self._paused_from = LectureState.CHECKING
            self._pending_answer = text
            return []
        self.state = LectureState.CHECKING
        return [{"type": "answer", "text": text}, self._state_message(), self._check()]

    def _is_answering(self) -> bool:
        return self.state == LectureState.ANSWERING or (
            self.state == LectureState.PAUSED and self._paused_from == LectureState.ANSWERING
        )

    def answer_failed(self) -> list[dict]:
        if not self._is_answering():
            return []
        if self.state == LectureState.PAUSED:
            self._paused_from = self._answering_from
            return []
        if self._answering_from == LectureState.LECTURING:
            return self._continue_lecture()
        self.state = LectureState.CHECKING
        return [self._state_message(), self._check()]

    def understood(self, value: bool) -> list[dict]:
        if self.state != LectureState.CHECKING:
            return []
        if not value and self.retries < 2:
            return self._begin_answer()
        if not value:
            self.review_questions.append(self.question_text)
        self.current_index = self.resume_index
        return self._continue_lecture()

    def pause(self) -> list[dict]:
        if self.state in (LectureState.PAUSED, LectureState.FINISHED):
            return []
        self._paused_from = self.state
        self.state = LectureState.PAUSED
        return [self._state_message()]

    def resume(self) -> list[dict]:
        if self.state != LectureState.PAUSED:
            return []
        self.state = self._paused_from
        if self.state == LectureState.LECTURING:
            return self._continue_lecture()

        messages = [self._state_message()]
        if self.state == LectureState.CHECKING:
            if self._pending_answer is not None:
                messages.append({"type": "answer", "text": self._pending_answer})
                self._pending_answer = None
            messages.append(self._check())
        return messages

    def attention(self, state: AttentionState, now: float) -> list[dict]:
        if self.state != LectureState.LECTURING:
            return []
        reminder = self.attention_monitor.update(state, now)
        return [reminder] if reminder else []
