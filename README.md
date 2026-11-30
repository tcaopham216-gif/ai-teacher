# AI Teacher

Trợ lý giáo viên AI chạy trên máy cá nhân. Ứng dụng giảng theo từng đoạn, dừng để trả lời câu hỏi, kiểm tra mức hiểu rồi tiếp tục ở đoạn đang học. Khi bật camera, trình duyệt đánh giá mức tập trung để ứng dụng có thể gửi lời nhắc.

## Yêu cầu

- Git và Python 3.12 hoặc 3.11 có hỗ trợ `venv`. Trên Windows, cài thêm Python Launcher (`py`).
- Trình duyệt hiện đại. Camera và micrô là tùy chọn. Có thể nhập câu hỏi bằng ô chat.

## Cài đặt và chạy

Sao chép URL clone từ repo và dùng nó thay cho `<url-repo>`.

```text
git clone <url-repo>
cd ai-teacher
```

Windows PowerShell

```powershell
.\scripts\setup.ps1
.\scripts\run.ps1
```

macOS hoặc Linux

```bash
bash scripts/setup.sh
bash scripts/run.sh
```

Script cài đặt tạo `.venv`, cài dependencies và sao chép `.env.example` sang `.env` nếu file chưa tồn tại. Sau khi khởi động, mở `http://127.0.0.1:8000`. Backend hiển thị trang tạm nếu giao diện lớp học chưa có.

## Cấu hình LLM

| `LLM_PROVIDER` | Cách dùng |
| --- | --- |
| `mock` | Mặc định. Dùng bài giảng mẫu và câu trả lời tiếng Việt, chạy không cần mạng hay khóa API sau khi cài đặt. |
| `ollama` | Khởi động Ollama rồi tải model, ví dụ `ollama pull qwen2.5:7b`. Đặt `OLLAMA_BASE_URL` và `OLLAMA_MODEL` theo cấu hình cục bộ. |
| `openai` | Điền `OPENAI_API_KEY` và `OPENAI_MODEL`. Với máy chủ tương thích OpenAI, đặt `OPENAI_BASE_URL` thành URL API gốc, thường kết thúc bằng `/v1`. Khi để trống, backend dùng API OpenAI. |

Đổi provider trong `.env`, sau đó khởi động lại backend. Các biến về ngưỡng nhắc tập trung, thời gian giữa hai lời nhắc và đường dẫn SQLite có trong `.env.example`.

## Quyền riêng tư

- Trình duyệt xử lý ảnh camera trên máy. Backend nhận trạng thái và điểm tập trung. Ảnh và video không được lưu.
- Nhận dạng giọng nói của Chrome có thể gửi âm thanh đến máy chủ Google. Để học với dữ liệu chỉ xử lý trên máy, nhập câu hỏi bằng ô chat và chọn provider `mock` hoặc Ollama cục bộ.
- SQLite lưu bài giảng, phiên học, nhật ký câu hỏi, câu trả lời và lời nhắc, cùng thống kê tập trung tổng hợp.
- Khi dùng dịch vụ LLM từ xa, backend gửi nội dung cần thiết để sinh bài giảng hoặc trả lời câu hỏi tới dịch vụ đã cấu hình.
- Theo kế hoạch của giai đoạn 2, ảnh màn hình chỉ được chụp từng khung khi học sinh hỏi và đã bật chia sẻ. Khung hình sẽ được gửi tới LLM đã chọn và không được lưu.

## Cấu trúc thư mục

| Thư mục | Nội dung |
| --- | --- |
| `backend/app/` | FastAPI, WebSocket, FSM, provider và SQLite |
| `frontend/` | Giao diện lớp học chạy trong trình duyệt |
| `tests/` | Kiểm thử FSM, tập trung, REST và WebSocket |
| `scripts/` | Cài đặt và khởi động trên Windows, macOS và Linux |
| `docs/` | Kiến trúc và giao thức |

## Lộ trình

1. Bài giảng, hỏi đáp, kiểm tra mức hiểu, lời nhắc tập trung và tương tác bằng văn bản hoặc giọng nói.
2. Trả lời câu hỏi dựa trên nội dung màn hình với model có thị giác hoặc OCR.
3. Quản lý bài giảng, lịch học, bài kiểm tra và báo cáo tập trung.
4. Nhận dạng và tổng hợp giọng nói cục bộ, hỗ trợ nhiều học sinh.

## Chạy kiểm thử

Windows PowerShell

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

macOS hoặc Linux

```bash
.venv/bin/python -m pytest -q
```

Bộ test chạy với provider mock và SQLite tạm, không cần mạng hoặc khóa API.
