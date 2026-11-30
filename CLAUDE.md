# AI Teacher — quy tắc dự án

Đọc `docs/ARCHITECTURE.md` trước khi làm bất cứ việc gì. Đó là nguồn sự thật cho kiến trúc và giao thức.

## Phân vai
- **Claude**: phân tích yêu cầu, thiết kế kiến trúc và giao thức, chia nhiệm vụ, viết brief (`docs/tasks/`), review, kiểm chứng tiêu chí, giao lại khi chưa đạt. Claude không tự viết code ứng dụng.
- **Codex**: `backend/`, `tests/`, hạ tầng repo (README, scripts, requirements, .gitignore, LICENSE, CI).
- **Antigravity**: `frontend/` (UI, camera + MediaPipe, Web Speech, client WebSocket).

## Quy tắc chung
- Không sửa file ngoài phạm vi nhiệm vụ được giao. Đổi giao thức → phải sửa `docs/ARCHITECTURE.md` và báo lại.
- Không commit `.env`, khóa API, ảnh/video, file DB.
- Mặc định `LLM_PROVIDER=mock` để repo luôn chạy được không cần key.
- Python 3.11 hoặc 3.12. Ngôn ngữ giao diện và lời giảng mặc định: tiếng Việt.
