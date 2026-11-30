# Trạng thái nhiệm vụ

| ID | Nhiệm vụ | Giao cho | Trạng thái | Kiểm chứng (Claude) |
|---|---|---|---|---|
| T1 | Backend MVP + hạ tầng repo | Codex | ✅ Đạt | Bản clone sạch: `scripts\setup.ps1` OK, `pytest` 30/30 pass, `/api/health` OK |
| T2 | Frontend lớp học MVP | Antigravity | ✅ Đạt | Trên trình duyệt: tạo bài → vào lớp → giảng → hỏi giữa chừng → trả lời + kiểm tra hiểu → "Em hiểu rồi" → giảng tiếp đúng đoạn → sang các đoạn sau; từ chối camera vẫn học được; 0 lỗi console |

## Chưa kiểm chứng
- Nhận diện tập trung bằng webcam thật (MediaPipe) và lời nhắc sau ≥8s quay đi: logic backend đã có test, phần camera cần thử với webcam thật.
- Provider `ollama` / `openai` với dịch vụ thật (mới test bằng HTTP giả lập).
- `scripts/setup.sh`, `scripts/run.sh` trên Linux/macOS.

## Việc tiếp theo (Giai đoạn 2–4, xem ARCHITECTURE mục 7)
- T3: đọc màn hình (`getDisplayMedia` + LLM vision, OCR fallback).
- T4: quản lý bài giảng, lên lịch (APScheduler), bài kiểm tra trắc nghiệm + chấm điểm, báo cáo tập trung.
- Nhỏ: `scripts/run.ps1`/`run.sh` nên đọc `HOST`/`PORT` từ `.env` thay vì cố định 127.0.0.1:8000.
