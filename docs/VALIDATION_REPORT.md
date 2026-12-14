# Nghiệm thu hệ thống mô phỏng HEC

## Khởi động và trình diễn

Từ thư mục gốc, chạy `docker compose up --build --wait`. Mở [dashboard](http://127.0.0.1:8000) và [OpenAPI](http://127.0.0.1:8000/docs). Có thể chạy bản nhẹ bằng các lệnh uv và npm trong [README](../README.md).

1. Trong **Overview**, kiểm tra kW nhu cầu, kWh trong ngày và phân bố theo tầng. Dùng **Step** để tăng đúng một khoảng 5 phút.
2. Mở **Digital Twin**, chọn camera **Front** rồi **Isometric**. Chọn **Electrical**, tầng **L2** và tìm **Classroom 2A**. Dùng **Exploded**, **X-Ray**, **Heatmap** và **Hardware** để kiểm tra các chế độ hiển thị.
3. Trong **Scenarios**, chọn **Voltage deviation**, rồi vào **Anomaly Detection**. Mở bằng chứng và dùng **Locate in twin**. Chọn **Energy meter offline**, kiểm tra công tơ ảo của tầng 2 trong **Devices & Gateway**, rồi nạp lại **Normal teaching day** để phục hồi.
4. Trong **DataMate**, hỏi “How much electricity did the building consume today?” và mở **Validated query plan**. Có thể so sánh tầng 2 và 3 bằng câu hỏi mẫu. Số liệu gắn nguồn mô phỏng.
5. Chọn **Lights left on** và mở **Optimization**. So sánh năng lượng theo cùng tập khoảng đo. Chọn **Reports & Export** để tải CSV/JSON. Dùng **Replay saved history** để phát lại run đã lưu.

## Lệnh tái kiểm tra

```sh
uv sync --locked
uv run ruff check ai backend gateway simulation tests deployment
uv run pytest -q
uv run python deployment/verify_full.py
uv run python deployment/verify_full.py --verify-reconnect
cd experiment_page
npm ci
npm run lint
npm run typecheck
npm run build
npm run test:e2e
```

Chạy các lệnh `verify_full.py` với Compose đang hoạt động. Tùy chọn `--verify-reconnect` chỉ dừng và khởi động lại Mosquitto của dự án, nên chạy trên stack thử nghiệm. Đối với Windows có Chrome cài sẵn, Playwright dùng Chrome đó. Nếu không có Chrome, chạy `npx playwright install chromium` trước. Playwright mặc định khởi động backend thử nghiệm và Vite. Để kiểm thử bản build Compose, đặt `HEC_TEST_URL=http://127.0.0.1:8000` trước khi chạy. Các lượt Compose của báo cáo này dùng cổng 8001 để tách khỏi môi trường phát triển.

Playwright đặt ảnh vào `.local/verification` và lưu `browser-timing.json`. Bộ ảnh gồm kiến trúc isometric, trước và sau, tuyến điện, tách tầng, X-Ray, heatmap, bảng kiểm tra phòng và nhánh điện, dashboard, dự báo, bất thường, sự cố điện, DataMate, tối ưu và hai ảnh màn hình nhỏ. Mở ảnh ở độ phân giải gốc để kiểm tra chữ nhỏ và chi tiết mô hình.

Để tái tạo dataset, chạy `uv run python -m ai.datasets build artifacts/energy-dataset --seed 42 --per-card 8`, rồi `uv run python -m ai.datasets validate artifacts/energy-dataset` và `uv run python -m ai.evaluation --dataset artifacts/energy-dataset --split test`. Xem [AI.md](AI.md) để chạy preflight, đánh giá mô hình gốc, chuẩn bị QLoRA và xuất adapter.

## Cổng nghiệm thu

45 kiểm thử Python đạt. Bộ Playwright gồm hai luồng, bao phủ cả bảy nhóm thao tác yêu cầu. Bộ kiểm tra dữ liệu AI sinh và xác thực 192 bản ghi tổng hợp với 80 train, 56 validation và 56 test.

| # | Cổng | Kết quả | Bằng chứng |
| --- | --- | --- | --- |
| 1 | Nguồn nghiên cứu | PASS | Đã trích nội dung hai DOCX, hai PPTX, xem ảnh nhúng và sơ đồ; đối chiếu nguồn kiến trúc và nhà sản xuất. Các URL giới hạn truy cập ghi trong [kiểm toán](research/REFERENCE_PROJECT_AUDIT.md) và [nghiên cứu HEC](HEC_ARCHITECTURE.md). |
| 2 | Nhận diện HEC | PASS | Ảnh isometric, front và rear cho thấy tám tầng nổi, hầm trong chế độ tách tầng, mặt đứng hai lớp, lam bê tông theo nhịp hai tầng, cổng lõm và màu nhấn. Phòng và hầm dùng hình học suy luận. |
| 3 | Tương tác 3D | PASS | Playwright kiểm tra các chế độ, camera preset, tầng/phòng và điều hướng từ cảnh báo. Kiểm tra chuyên biệt xác nhận orbit và raycast trực tiếp vào Classroom 2A. |
| 4 | Nhất quán số học | PASS | Kiểm thử kWh, AC/DC, cộng tầng/phòng, lặp lại theo seed và mốc ngày ICT. Dashboard, AI và 3D đọc cùng hợp đồng. |
| 5 | Thiết bị ảo | PASS | PyModbus TCP kiểm tra cả hai profile, lỗi địa chỉ, từ chối ghi và khôi phục công tơ. Stack Compose chạy PostgreSQL/Mosquitto thật; đã kiểm tra dedup và nhận lại bản tin sau khi khởi động lại broker. |
| 6 | Dashboard | PASS | Dashboard, lịch sử, môi trường, dự báo, cảnh báo, tối ưu, thiết bị, kịch bản và xuất dữ liệu hoạt động với API chung; Playwright chạy trên bản build Compose. |
| 7 | EnergyMonitoring | PASS | Luật phát hiện và giải thích xác định có ID bằng chứng. Bộ đánh giá giữ riêng có 24 ca Monitoring tổng hợp đạt. |
| 8 | EnergyDataMate | PASS | Truy vấn đọc có phạm vi và kế hoạch được xác thực, trả kWh/đơn vị, thời gian và nguồn; 32 kiểm tra replay DataMate đạt. Các câu mơ hồ và ngoài phạm vi có kết quả riêng. |
| 9 | Chuẩn bị huấn luyện | PASS | Có sinh dataset, đánh giá, QLoRA, hợp đồng registry và preflight. Checkpoint, inference và tập huấn luyện trên GPU chưa được chạy. |
| 10 | Trình bày và sử dụng | PASS | Kiểm tra và chụp ảnh desktop 1440 × 1000 và mobile 390 × 844; sửa tuyến điện bị che, không tràn ngang, không phát hiện lỗi JavaScript trong các luồng đã kiểm tra. |
| 11 | An toàn và nguồn gốc | PASS | Nhãn SIMULATED, AC/DC tách riêng, thiết bị chỉ đọc, API chỉ cho điều khiển clock/scenario/replay và truy vấn phân tích. |
| 12 | Bảo trì và tái lập | PASS | UV và npm có lockfile, ứng dụng build được, lint/TypeScript chạy được, SQLite và PostgreSQL áp dụng migration và lệnh chạy được ghi ở README. |

## Hiệu năng và trạng thái mô hình

- Chrome headless dùng SwiftShader. Lượt chụp cuối đo 1,20 giây từ thiết lập test đến biểu đồ, rồi 2,36 giây đến canvas 3D trong luồng có thao tác chuyển trang. Các số đo bao gồm thời gian tương tác trong luồng kiểm thử.
- Số draw call/geometry đại diện trong Playwright: Architecture 55/3, Electrical 207/2, Exploded 234/2, X-Ray 215/2 và Heatmap 84/2. Các số đếm phụ thuộc chế độ, lựa chọn và thời điểm lấy mẫu. Renderer chạy theo nhu cầu ở các chế độ tĩnh, giới hạn DPR và tái sử dụng hình học. Không thấy tăng số hình học sau ba vòng chuyển chế độ trong kiểm tra chuyên biệt. Mức sử dụng bộ nhớ trình duyệt chưa đo theo thời gian dài.
- Một mẫu quay camera bằng SwiftShader đo xấp xỉ 8 Hz. Chưa đo trên GPU vật lý. 288 lần cập nhật engine độc lập có trung vị 0,55 ms, p95 0,97 ms, chưa tính lưu trữ hay vận chuyển MQTT.
- Primary SLM candidate là Qwen3-4B-Instruct-2507. [AI.md](AI.md) ghi các phương án thay thế, số liệu baseline và preflight GPU. Baseline dự báo số và luật phân tích đã chạy với dữ liệu tổng hợp. Benchmark Qwen, adapter QLoRA và Random Forest tùy chọn chưa chạy.

## Thay đổi và giới hạn

README được mở rộng; hồ sơ Word, PowerPoint và sơ đồ gốc được giữ. Source mới thuộc `simulation/`, `gateway/`, `backend/`, `database/`, `ai/`, `experiment_page/`, `deployment/`, `tests/` và `docs/`. Docker Compose và lockfile tái lập môi trường cục bộ. GitHub About có mô tả được yêu cầu và đủ 20 topics, trường website trống. Không có commit, push, tag hay triển khai công khai.

Hình học nội thất, topology điện, công suất và ngưỡng là giả định mô phỏng. Chưa có bản vẽ và dữ liệu HEC được cấp phép để đối chiếu hiện trạng. Chưa kiểm tra RTU vật lý, RS485, GPIO, hiệu chuẩn cảm biến, hiệu quả tiết kiệm tại HEC hoặc huấn luyện GPU. Mức dự báo và các khoảng sai số chỉ có ý nghĩa đối với dữ liệu đã chạy đánh giá.

Hai phiên mới được dùng cho hai gói độc lập là kiến trúc/Three.js và AI. Tối đa hai phiên chạy đồng thời. Mỗi phiên tiếp tục các hiệu chỉnh trong cùng gói và lưu nghiên cứu ở một tài liệu chung. Không có phiên cũ từ lượt khác được tái sử dụng. Phiên chính xử lý metadata, dữ liệu chung, engine, gateway, backend, dashboard, triển khai, kiểm tra tích hợp và báo cáo. Số token và chi phí không được đo.
