# T1 — Backend MVP + hạ tầng repo (giao cho: Codex)

**Vì sao Codex**: việc chủ yếu là Python thuần có logic chặt (FSM, chính sách nhắc nhở, provider) cần test đơn vị kỹ; Codex mạnh ở code + test chạy trong terminal.

## Mục tiêu
Xây backend FastAPI đúng `docs/ARCHITECTURE.md` (mục 3, 4, 5) và hạ tầng để repo clone về chạy được.

## Phạm vi file (chỉ được tạo/sửa những file này)
- `backend/app/__init__.py`, `backend/app/main.py` (tạo app, mount `frontend/` làm static ở `/`, nếu `frontend/index.html` chưa có thì trả trang placeholder)
- `backend/app/config.py` (pydantic-settings, đọc `.env`)
- `backend/app/core/lecture_fsm.py` — class `LectureSession` thuần, không I/O: các phương thức nhận sự kiện, trả về list message server→client (dict). Thời gian truyền vào dạng tham số `now: float`.
- `backend/app/core/attention.py` — `AttentionMonitor(distracted_seconds, cooldown)` với `update(state, now) -> reminder|None`.
- `backend/app/llm/base.py`, `mock.py`, `ollama.py`, `openai_compat.py`, `__init__.py` (`get_provider(settings)`). Interface: `async generate_lesson(topic, grade, duration_minutes, language) -> (title, chunks)`, `async answer(question, lesson_context, screen_context=None, simpler=False) -> str`. Mock trả nội dung tiếng Việt cố định, có cấu trúc, ≥5 chunks. Ollama/OpenAI dùng `httpx`; lỗi kết nối → thông báo rõ ràng, không crash server.
- `backend/app/services/lesson_gen.py`
- `backend/app/db.py`, `backend/app/models.py` (SQLModel: `Lesson` với `chunks` lưu JSON; `SessionLog` ghi câu hỏi/trả lời/nhắc nhở)
- `backend/app/api/lessons.py`, `backend/app/api/sessions.py`, `backend/app/ws.py`
- `tests/` : test FSM (mọi chuyển trạng thái trong mục 3, gồm resume đúng chunk sau câu hỏi, retry 2 lần), test AttentionMonitor (ngưỡng, cooldown, chỉ nhắc khi LECTURING), test REST, test WebSocket end-to-end với mock (start → chunk_done… → question → answer → check → understood → lecture_chunk cùng index → … → lecture_end).
- `requirements.txt` (ghim phiên bản tối thiểu), `requirements-dev.txt`, `pyproject.toml` (cấu hình pytest, `pythonpath = ["backend"]`)
- `.gitignore` (venv, `.env`, `data/*.db`, `__pycache__`, ảnh/video), `.env.example` (mọi biến trong mục 5, không có khóa thật), `LICENSE` (MIT, chủ sở hữu "tcaopham216-gif", năm 2026)
- `scripts/setup.ps1`, `scripts/run.ps1`, `scripts/setup.sh`, `scripts/run.sh` (tạo `.venv` bằng Python 3.12/3.11 — trên Windows dùng `py -3.12` rồi fallback `py -3.11`; cài requirements; copy `.env.example` → `.env` nếu chưa có; run = `uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000`)
- `.github/workflows/ci.yml` (Python 3.12, cài deps, chạy pytest)
- `README.md` bản đầu (tiếng Việt): mô tả, yêu cầu hệ thống, cài đặt & chạy từ lúc clone, cấu hình LLM (mock/ollama/openai), mục Quyền riêng tư (copy ý mục 6 ARCHITECTURE), cấu trúc thư mục, lộ trình, cách chạy test.

**Không được sửa**: `frontend/`, `docs/`, `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`.

## Tiêu chí hoàn thành (kiểm chứng được)
1. `py -3.12 -m venv .venv` + `pip install -r requirements.txt -r requirements-dev.txt` thành công.
2. `python -m pytest -q` pass toàn bộ, không cần mạng.
3. Chạy server với `LLM_PROVIDER=mock`, `GET /api/health` trả `{"status":"ok","llm_provider":"mock"}`; `POST /api/lessons` trả lesson ≥5 chunks.
4. Message WebSocket đúng tên/trường trong ARCHITECTURE mục 4.
5. Không có khóa thật, không có file `.env` trong repo.

## Cách chạy / test
```
scripts\setup.ps1
.venv\Scripts\python -m pytest -q
scripts\run.ps1
```
Khi xong, in tóm tắt: các file đã tạo, kết quả pytest, giả định đã đặt ra.
