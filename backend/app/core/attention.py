from typing import Literal

AttentionState = Literal["focused", "distracted", "absent"]

REMINDERS = {
    "distracted": "Em quay lại bài giảng nhé.",
    "absent": "Cô chưa thấy em trước camera. Khi sẵn sàng, em quay lại bài học nhé.",
}


class AttentionMonitor:
    def __init__(self, distracted_seconds: float, cooldown: float):
        self.distracted_seconds = distracted_seconds
        self.cooldown = cooldown
        self.unfocused_since: float | None = None
        self.last_reminder: float | None = None

    def reset_streak(self) -> None:
        self.unfocused_since = None

    def update(self, state: AttentionState, now: float) -> dict | None:
        if state == "focused":
            self.reset_streak()
            return None

        if self.unfocused_since is None:
            self.unfocused_since = now
        if now - self.unfocused_since < self.distracted_seconds:
            return None
        if self.last_reminder is not None and now - self.last_reminder < self.cooldown:
            return None

        self.last_reminder = now
        return {"type": "reminder", "text": REMINDERS[state], "reason": state}
