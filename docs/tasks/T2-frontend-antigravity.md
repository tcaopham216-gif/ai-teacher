# T2 — Frontend lớp học MVP (giao cho: Antigravity)

**Vì sao Antigravity**: việc nặng về UI trình duyệt (camera, MediaPipe WASM, Web Speech API, bố cục) và cần mở trình duyệt để kiểm tra trực quan.

## Mục tiêu
Một trang web tiếng Việt (HTML/CSS/JS thuần, ES modules, không build step, không Node) chạy được khi backend FastAPI phục vụ thư mục `frontend/` ở `/`. Đọc kỹ `docs/ARCHITECTURE.md` mục 1, 3, 4, 6 — giao thức ở mục 4 là bắt buộc, không tự đổi tên message.

## Phạm vi file (chỉ được tạo/sửa trong `frontend/`)
- `frontend/index.html`, `frontend/styles.css`
- `frontend/js/api.js` — gọi REST (`/api/lessons`, `/api/sessions`, `/api/health`)
- `frontend/js/session.js` — client WebSocket `/ws/sessions/{id}`, xử lý mọi message server→client
- `frontend/js/attention.js` — camera + MediaPipe Tasks Vision `FaceLandmarker` (import ESM từ `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14`, model `face_landmarker.task` từ storage.googleapis.com). Tính trạng thái: `absent` (không thấy mặt), `distracted` (yaw/pitch đầu vượt ngưỡng ~25°/20° hoặc mắt nhắm từ blendshapes `eyeBlinkLeft/Right` > 0.6 kéo dài), ngược lại `focused`. Gửi `{"type":"attention","state","score"}` mỗi 1 giây. Nếu không có camera hoặc người dùng từ chối → hiện thông báo, tắt theo dõi, lớp học vẫn chạy.
- `frontend/js/speech.js` — TTS `speechSynthesis` (giọng `vi-VN` nếu có) đọc `lecture_chunk`/`answer`/`check`/`reminder`; khi đọc xong `lecture_chunk` thì gửi `chunk_done`. Nếu tắt TTS thì gửi `chunk_done` sau thời gian ước theo độ dài chữ. STT `SpeechRecognition` (`vi-VN`) qua nút "Giơ tay hỏi" (giữ để nói); trình duyệt không hỗ trợ → ẩn nút, dùng ô chat. Khi học sinh bắt đầu hỏi thì dừng TTS ngay.
- `frontend/js/app.js` — luồng trang.

## Giao diện
1. Màn hình tạo bài: nhập chủ đề, lớp, thời lượng → "Tạo bài giảng"; danh sách bài đã tạo → chọn → "Vào lớp".
2. Lớp học: khung bài giảng (chunk hiện tại nổi bật, thanh tiến độ index/total), khung camera nhỏ + chỉ báo tập trung (xanh/vàng/đỏ), khung hội thoại (câu hỏi, trả lời, câu kiểm tra với 2 nút "Em hiểu rồi" / "Em chưa hiểu" → gửi `understood`), toast nhắc nhở, nút Bắt đầu / Tạm dừng / Tiếp tục, bật/tắt giọng đọc, nhãn trạng thái FSM.
3. Ghi chú quyền riêng tư nhỏ: "Hình ảnh camera chỉ xử lý trên máy này".
Responsive, dễ đọc, không dùng framework CSS từ CDN.

## Tiêu chí hoàn thành (kiểm chứng được)
1. Không có lỗi console khi tải trang (trừ khi backend chưa chạy → hiện thông báo thân thiện).
2. Với backend `LLM_PROVIDER=mock`: tạo bài → vào lớp → Bắt đầu → các chunk lần lượt hiện và được đọc → gõ câu hỏi giữa chừng → bài dừng, hiện trả lời và câu kiểm tra → bấm "Em hiểu rồi" → giảng tiếp đúng chunk đang dở → hết bài hiện `lecture_end`.
3. Quay mặt đi ≥8s → nhận và hiển thị `reminder`.
4. Từ chối quyền camera → lớp học vẫn chạy.
5. Chỉ sửa file trong `frontend/`.

## Cách chạy / test
Backend do Codex làm song song ở `backend/`. Nếu backend đã có: `scripts\setup.ps1` rồi `scripts\run.ps1`, mở http://127.0.0.1:8000. Nếu chưa có, viết theo đúng giao thức rồi kiểm tra tĩnh (mở trang, kiểm tra không lỗi cú pháp). Khi xong, in tóm tắt: file đã tạo, đã kiểm tra những gì, giả định đã đặt.
