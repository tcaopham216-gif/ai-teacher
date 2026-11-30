from app.core.attention import AttentionMonitor
from app.core.lecture_fsm import LectureSession


def test_attention_threshold_cooldown_and_reason():
    monitor = AttentionMonitor(distracted_seconds=8, cooldown=30)
    assert monitor.update("distracted", now=0) is None
    assert monitor.update("absent", now=7.99) is None
    absent = monitor.update("absent", now=8)
    assert absent["reason"] == "absent"
    assert monitor.update("distracted", now=37.99) is None
    distracted = monitor.update("distracted", now=38)
    assert distracted["reason"] == "distracted"
    assert distracted["text"] != absent["text"]


def test_focused_resets_the_streak_but_keeps_cooldown():
    monitor = AttentionMonitor(distracted_seconds=8, cooldown=30)
    assert monitor.update("distracted", now=0) is None
    assert monitor.update("focused", now=7) is None
    assert monitor.update("absent", now=8) is None
    assert monitor.update("absent", now=16)["type"] == "reminder"
    assert monitor.update("focused", now=17) is None
    assert monitor.update("distracted", now=18) is None
    assert monitor.update("distracted", now=26) is None
    assert monitor.update("distracted", now=46)["type"] == "reminder"


def test_no_reminders_outside_lecturing():
    session = LectureSession(["Một"], distracted_seconds=0, cooldown=0)
    assert session.attention("absent", now=0) == []
    session.start()
    assert session.attention("absent", now=1)[0]["type"] == "reminder"
    session.question()
    assert session.attention("absent", now=2) == []
    session.answer_ready("Giải thích", "Vì sao?")
    assert session.attention("absent", now=3) == []
    session.understood(True)
    session.pause()
    assert session.attention("absent", now=4) == []
    session.resume()
    session.chunk_done(0)
    assert session.attention("absent", now=5) == []


def test_time_spent_paused_does_not_count_as_distraction():
    session = LectureSession(["Một"])
    session.start()
    assert session.attention("absent", now=0) == []
    session.pause()
    session.resume()
    assert session.attention("absent", now=40) == []
    assert session.attention("absent", now=48)[0]["type"] == "reminder"
