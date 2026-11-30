# Kiến trúc — AI Teacher

Trợ lý giáo viên AI chạy local: giảng bài, theo dõi mức tập trung của học sinh qua camera, nhắc nhở khi mất tập trung, dừng để trả lời câu hỏi, kiểm tra mức hiểu rồi giảng tiếp. Các giai đoạn sau thêm đọc màn hình, lên lịch và bài kiểm tra.

## 1. Tổng quan

```
┌──────────────────────── Trình duyệt (frontend/) ────────────────────────┐
│  Camera ──► MediaPipe FaceLandmarker (JS, chạy trong trình duyệt)        │
│             └─► attention score (0..1) mỗi ~1s ──┐                       │
│  Micro ──► Web Speech API (STT) ──► câu hỏi ─────┤                       │
│  Ô chat (fallback text) ─────────────────────────┤   WebSocket            │
│  TTS (speechSynthesis) ◄── lecture_chunk/answer ◄┤   /ws/sessions/{id}    │
│  Màn hình (getDisplayMedia, giai đoạn 2) ────────┘                       │
└───────────────────────────────────────────────────┬──────────────────────┘
                                                    │ JSON
┌──────────────────────── Backend (backend/, FastAPI) ─────────────────────┐
│  api/        REST: lessons, sessions, health                              │
│  ws          WebSocket điều phối phiên học                                │
│  core/lecture_fsm.py   máy trạng thái bài giảng (thuần Python, test được) │
│  core/attention.py     chính sách nhắc nhở (ngưỡng, cooldown)             │
│  llm/        provider: mock (mặc định) | ollama | openai-compatible       │
│  services/lesson_gen.py  sinh bài giảng thành các đoạn (chunks)           │
│  db/         SQLite qua SQLModel                                          │
└───────────────────────────────────────────────────────────────────────────┘
```

Ảnh camera **không bao giờ rời trình duyệt**. Backend chỉ nhận điểm số tập trung.

## 2. Tech stack và lý do

| Phần | Lựa chọn | Lý do |
|---|---|---|
| Backend | Python 3.11/3.12, FastAPI, Uvicorn, WebSocket | Hệ sinh thái AI tốt nhất, async, WebSocket sẵn. Không dùng 3.13+ để tránh lỗi wheel của thư viện ML. |
| Frontend | HTML + JS thuần (ES modules), FastAPI phục vụ tĩnh | Không cần Node/build step → clone về là chạy. |
| Nhận diện tập trung | MediaPipe Tasks Vision `FaceLandmarker` (JS, WASM, tải từ CDN jsdelivr) | Chạy realtime trên CPU trong trình duyệt, có head pose + blendshapes (nhắm mắt), dữ liệu ảnh ở lại máy. |
| Hội thoại | Web Speech API: `SpeechRecognition` (STT) + `speechSynthesis` (TTS), luôn có ô chat text | Miễn phí, không cài gì. Lưu ý: STT của Chrome gửi âm thanh tới Google — README phải ghi rõ; chế độ chỉ-text là phương án hoàn toàn local. Giai đoạn sau: faster-whisper + Piper chạy local. |
| LLM | Interface `LLMProvider`; `mock` (mặc định, không cần gì), `ollama` (local, ví dụ `qwen2.5:7b`), `openai` (API tương thích OpenAI, cần key) | `mock` đảm bảo clone về chạy được và test được không cần mạng/key. Ollama là phương án local thật. |
| Đọc màn hình (GĐ2) | `getDisplayMedia` → chụp khung hình khi học sinh hỏi → LLM có vision (Ollama `llava`/`qwen2.5vl`, hoặc OpenAI) ; fallback: Tesseract OCR | Chỉ chụp khi cần, không ghi video. |
| Lưu trữ | SQLite (`data/ai_teacher.db`) qua SQLModel | Không cần server DB. |
| Lập lịch (GĐ3) | APScheduler trong backend + bảng `schedules` | Chạy trong tiến trình, không cần cron. |
| Test | pytest + httpx/TestClient | Chuẩn. |

## 3. Máy trạng thái bài giảng

Bài giảng = danh sách `chunks` (mỗi chunk 2–5 câu). Con trỏ `current_index` chỉ tăng khi client báo đã đọc xong chunk (`chunk_done`), nên ngắt lời không làm mất tiến độ.

```
IDLE --start--> LECTURING
LECTURING --chunk_done (còn chunk)--> LECTURING (index+1, gửi chunk kế)
LECTURING --chunk_done (hết chunk)--> FINISHED
LECTURING --question--> ANSWERING (lưu resume_index = index hiện tại)
ANSWERING --(trả lời xong)--> CHECKING
CHECKING --understood=true--> LECTURING (gửi lại chunk resume_index)
CHECKING --understood=false, retries<2--> ANSWERING (giảng lại đơn giản hơn)
CHECKING --understood=false, retries>=2--> LECTURING (ghi chú "sẽ ôn lại cuối buổi")
LECTURING/CHECKING --question--> ANSWERING (câu hỏi mới)
bất kỳ (trừ FINISHED) --pause--> PAUSED ; PAUSED --resume--> trạng thái trước
```

Nhắc nhở mất tập trung: chỉ trong `LECTURING`. Nếu `state != focused` liên tục ≥ `ATTENTION_DISTRACTED_SECONDS` (mặc định 8s) → gửi `reminder`; cooldown `ATTENTION_REMINDER_COOLDOWN` (mặc định 30s). Lời nhắc khác nhau cho `distracted` và `absent`. Logic nằm ở backend (thuần, nhận `now` làm tham số → test được).

## 4. Giao thức

### REST
- `GET  /api/health` → `{"status":"ok","llm_provider":"mock"}`
- `POST /api/lessons` body `{"topic": str, "grade": str|null, "duration_minutes": int=10, "language": "vi"}` → `Lesson`
- `GET  /api/lessons`, `GET /api/lessons/{id}`
- `Lesson` = `{"id", "topic", "grade", "language", "title", "chunks": [str], "created_at"}`
- `POST /api/sessions` body `{"lesson_id": int}` → `{"session_id": str}`

### WebSocket `/ws/sessions/{session_id}` (JSON, trường `type`)

Client → server:
| type | trường | ý nghĩa |
|---|---|---|
| `start` | — | bắt đầu giảng |
| `chunk_done` | `index` | TTS/hiển thị xong chunk |
| `question` | `text`, `screen_context?` | học sinh hỏi |
| `understood` | `value: bool` | trả lời câu kiểm tra |
| `attention` | `state: focused\|distracted\|absent`, `score: 0..1` | gửi ~1 lần/giây |
| `pause` / `resume` | — | tạm dừng / tiếp tục |

Server → client:
| type | trường |
|---|---|
| `state` | `state`, `index`, `total` |
| `lecture_chunk` | `index`, `total`, `text` |
| `answer` | `text` |
| `check` | `text` (ví dụ "Em đã hiểu phần này chưa?") |
| `reminder` | `text`, `reason: distracted\|absent` |
| `lecture_end` | `text` (lời kết) |
| `error` | `message` |

## 5. Cấu hình (`.env`)
`LLM_PROVIDER=mock|ollama|openai`, `OLLAMA_BASE_URL=http://localhost:11434`, `OLLAMA_MODEL=qwen2.5:7b`, `OPENAI_API_KEY=`, `OPENAI_BASE_URL=`, `OPENAI_MODEL=`, `ATTENTION_DISTRACTED_SECONDS=8`, `ATTENTION_REMINDER_COOLDOWN=30`, `DATABASE_URL=sqlite:///data/ai_teacher.db`, `HOST=127.0.0.1`, `PORT=8000`.

## 6. Quyền riêng tư
- Camera: xử lý trong trình duyệt; chỉ gửi `state` + `score`. Không lưu ảnh/video.
- Màn hình (GĐ2): chỉ chụp 1 khung khi học sinh hỏi và bật chia sẻ; gửi tới LLM đã cấu hình; không lưu.
- Lưu trong SQLite: bài giảng, phiên học, log câu hỏi/trả lời, thống kê tập trung tổng hợp.
- STT của trình duyệt Chrome xử lý âm thanh trên server Google.

## 7. Lộ trình

| GĐ | Nội dung | Tiêu chí xong |
|---|---|---|
| 1 — MVP | Sinh bài giảng (mock/ollama/openai), phiên học WebSocket, FSM, nhắc nhở tập trung qua camera, hỏi–đáp–kiểm tra hiểu–giảng tiếp, UI 1 trang, TTS/STT + chat | Clone → cài → chạy → giảng hết 1 bài với provider mock; test pass |
| 2 — Màn hình | Chia sẻ màn hình, đưa ngữ cảnh màn hình vào câu trả lời, provider vision, OCR fallback | Hỏi "trên màn hình là gì" → trả lời đúng ngữ cảnh |
| 3 — Giáo viên thực thụ | Quản lý bài giảng (sửa/xóa), lên lịch buổi học (APScheduler), sinh & chấm bài kiểm tra trắc nghiệm, báo cáo tập trung theo buổi | CRUD + lịch nhắc + quiz chấm điểm |
| 4 — Local hoàn toàn | faster-whisper STT, Piper TTS, nhiều học sinh/khuôn mặt | Chạy offline không cần Google |
