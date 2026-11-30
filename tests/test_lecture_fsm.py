import pytest

from app.core.lecture_fsm import LectureSession


def check_answer(session, question="Vì sao?", *, simpler=False):
    messages = session.answer_ready("Giải thích", question, simpler=simpler)
    assert [message["type"] for message in messages] == ["answer", "state", "check"]
    assert messages[1]["state"] == "CHECKING"


def test_start_advance_and_finish():
    session = LectureSession(["Một", "Hai"])
    assert session.state == "IDLE"
    assert session.chunk_done(0) == []
    assert session.question() == []
    assert session.understood(True) == []
    assert session.resume() == []
    assert session.start() == [
        {"type": "state", "state": "LECTURING", "index": 0, "total": 2},
        {"type": "lecture_chunk", "index": 0, "total": 2, "text": "Một"},
    ]
    assert session.start() == []
    assert session.chunk_done(1) == []
    assert session.chunk_done(0)[1]["text"] == "Hai"
    assert session.chunk_done(0) == []
    state, end = session.chunk_done(1)
    assert state["state"] == "FINISHED"
    assert end["type"] == "lecture_end"
    assert session.pause() == []
    assert session.resume() == []
    assert session.start() == []


def test_question_resumes_the_interrupted_chunk():
    session = LectureSession(["Một", "Hai", "Ba"])
    session.start()
    interrupted = session.chunk_done(0)[1]
    assert session.question()[0]["state"] == "ANSWERING"
    assert session.chunk_done(1) == []
    assert session.question() == []
    check_answer(session)
    assert session.chunk_done(1) == []
    assert session.understood(True)[1] == interrupted
    assert session.chunk_done(1)[1]["index"] == 2


def test_two_simpler_retries_then_review_at_the_end():
    session = LectureSession(["Một"])
    session.start()
    session.question()
    check_answer(session)
    for retry in (1, 2):
        assert session.understood(False)[0]["state"] == "ANSWERING"
        check_answer(session, simpler=True)
        assert session.retries == retry
    assert session.understood(False)[1]["index"] == 0
    assert session.review_questions == ["Vì sao?"]
    assert "Vì sao?" in session.chunk_done(0)[1]["text"]


def test_question_while_checking_starts_a_new_retry_budget():
    session = LectureSession(["Một"])
    session.start()
    session.question()
    check_answer(session)
    session.understood(False)
    check_answer(session, simpler=True)
    assert session.question()[0]["state"] == "ANSWERING"
    check_answer(session, "Câu mới?")
    assert session.question_text == "Câu mới?"
    assert session.retries == 0
    assert session.understood(True)[1]["index"] == 0


@pytest.mark.parametrize(
    ("previous_state", "resume_messages"),
    [
        ("IDLE", ["state"]),
        ("LECTURING", ["state", "lecture_chunk"]),
        ("ANSWERING", ["state"]),
        ("CHECKING", ["state", "check"]),
    ],
)
def test_pause_resumes_the_previous_state(previous_state, resume_messages):
    session = LectureSession(["Một"])
    if previous_state != "IDLE":
        session.start()
    if previous_state in ("ANSWERING", "CHECKING"):
        session.question()
    if previous_state == "CHECKING":
        check_answer(session)

    assert session.pause()[0]["state"] == "PAUSED"
    assert session.pause() == []
    assert session.chunk_done(0) == []
    assert session.question() == []
    messages = session.resume()
    assert [message["type"] for message in messages] == resume_messages
    assert messages[0]["state"] == previous_state
    assert messages[0]["index"] == 0


def test_answer_ready_during_pause_is_delivered_on_resume():
    session = LectureSession(["Một"])
    session.start()
    session.question()
    session.pause()
    assert session.answer_ready("Trả lời", "Vì sao?") == []
    assert session.state == "PAUSED"
    state, answer, check = session.resume()
    assert state["state"] == "CHECKING"
    assert answer == {"type": "answer", "text": "Trả lời"}
    assert check["type"] == "check"
    session.pause()
    assert [message["type"] for message in session.resume()] == ["state", "check"]


def test_failed_answer_can_be_retried_without_losing_the_previous_question():
    session = LectureSession(["Một"])
    session.start()
    session.question()
    assert session.answer_failed()[1]["type"] == "lecture_chunk"
    session.question()
    check_answer(session)
    session.question()
    assert session.answer_failed()[0]["state"] == "CHECKING"
    assert session.question_text == "Vì sao?"
    session.understood(False)
    session.pause()
    assert session.answer_failed() == []
    assert session.resume()[0]["state"] == "CHECKING"
    assert session.retries == 0
