# AIoT-BEOMS-DT

**[Mở bản mô phỏng HEC 3D trên GitHub Pages](https://tronkishere.github.io/AIoT-BEOMS-DT/#twin)** · [Dashboard năng lượng](https://tronkishere.github.io/AIoT-BEOMS-DT/#dashboard)

**AIoT-based Building Energy Optimization and Management System with Digital Twin**

Nền tảng nghiên cứu quản lý và tối ưu hóa năng lượng tòa nhà bằng AIoT, với công tơ ảo, dự báo phụ tải, phát hiện bất thường, EnergyMonitoring, EnergyDataMate và bản sao số 3D tương tác. Ca nghiên cứu là **tòa HEC nguyên bản của Đại học Văn Hiến**, gồm tám tầng nổi và một tầng hầm.

Bản công khai chạy engine Python trong trình duyệt qua WebAssembly. Người xem có thể đổi kịch bản, khám phá tòa nhà, xem dự báo và hỏi DataMate. Lịch sử bản công khai thuộc phiên trình duyệt. Dùng [Docker Compose](#chạy-trên-máy) để thử PostgreSQL, MQTT, Modbus TCP và FastAPI.

## Cấu hình nghiên cứu

- Bản sao số HEC có 36 không gian mô phỏng, gồm phòng học, phòng thí nghiệm, khu hành chính và các vùng dịch vụ. Số liệu theo phòng, tầng và toàn tòa nhà dùng chung một đồng hồ 5 phút.
- Mạng điện AC có công tơ ảo ba pha ở tủ chính và các tầng, cùng công tơ một pha cho nhánh Classroom 2A. Bàn thí nghiệm DC 12 V có số đo và bộ đếm riêng.
- Có 25 kịch bản, gồm ngày học, ngoài giờ, quá ngưỡng nhu cầu, lệch điện áp và gián đoạn truyền dữ liệu. Có thể chạy theo seed, tiến từng bước và phát lại lịch sử.

## Thử bản mô phỏng

Trong [Energy Dashboard](https://tronkishere.github.io/AIoT-BEOMS-DT/#dashboard), chọn phòng hoặc tầng và một khoảng thời gian để xem công suất, điện năng và phụ tải của khu vực. Trang cũng cho thấy nhu cầu toàn tòa so với ngưỡng mô phỏng và trạng thái công tơ trong phạm vi đang xem.

### Dashboard năng lượng — Từ tòa nhà đến từng tầng

Mở [Overview](https://tronkishere.github.io/AIoT-BEOMS-DT/#overview) để xem công suất hiện tại, điện năng trong ngày, đỉnh phụ tải và số cảnh báo. Chọn tầng trong **Demand by floor** để đổi phạm vi biểu đồ. Cuộn xuống để xem điện năng theo khoảng 5 phút, cơ cấu phụ tải, các phòng tiêu thụ nhiều và đường dự báo.

[![Ảnh toàn trang dashboard HEC, từ bốn chỉ số chính đến biểu đồ theo tầng, phụ tải theo nhóm và dự báo.](docs/screenshots/hec-dashboard-full.png)](docs/screenshots/hec-dashboard-full.png)

### Dự báo — Công suất trong giờ tiếp theo

Mở [Forecasting](https://tronkishere.github.io/AIoT-BEOMS-DT/#forecast) để so sánh công suất đã mô phỏng với dự báo 12 khoảng 5 phút. Đường chấm biểu thị khoảng dự báo, còn bảng dưới biểu đồ cho biết công suất dự báo theo từng mốc.

![Dự báo phụ tải trong giờ tiếp theo với công suất thực tế mô phỏng, đường dự báo và khoảng dự báo.](docs/screenshots/hec-forecast.png)

### Toàn cảnh tòa HEC

Mở **Digital Twin** và chọn **Architecture**. Kéo để xoay, cuộn để thu phóng và kéo chuột phải để dịch chuyển. Chọn **Front** để xem nhịp lam và cổng chính, hoặc **Exploded** và **X-Ray** để xem các tầng, tầng hầm và bố trí phòng minh họa. Ba ảnh 3D bên dưới được chụp từ bản Docker Compose.

![Mô hình 3D tòa HEC với mặt đứng hai lớp, lam đứng và cổng chính.](docs/screenshots/hec-architecture.png)

### Classroom 2A — Xem công suất và cảm biến

Chọn **Heatmap** và tầng **L2**. Bấm biểu tượng tìm kiếm, nhập **Classroom 2A**, rồi chọn phòng. Bảng chi tiết hiển thị công suất hiện tại, điện năng trong ngày, lịch, ước lượng số người và số đọc môi trường. Mở **Connected loads** hoặc **Interval history** để xem thêm phụ tải và lịch sử.

![Classroom 2A được đánh dấu trong heatmap, kèm công suất, điện năng và dữ liệu cảm biến mô phỏng.](docs/screenshots/hec-classroom-2a.png)

### Lệch điện áp — Từ cảnh báo đến nhánh điện

Trong **Scenarios**, chọn **Voltage deviation** và bấm **Load scenario**. Mở **Anomaly Detection**, xem bằng chứng trong **EnergyMonitoring assessment**, rồi bấm **Locate in twin**. Chọn **Electrical** để xem trạng thái các nhánh. Nạp lại **Normal teaching day** để quay về kịch bản cơ sở.

![Các nhánh điện được đánh dấu theo cảnh báo lệch điện áp trong Digital Twin.](docs/screenshots/hec-voltage-deviation.png)

Trong **DataMate**, thử hỏi “Điện năng tiêu thụ hôm nay của tòa nhà là bao nhiêu?” và mở **Validated query plan** để xem phạm vi và thời gian truy vấn. Dùng **Reports & Export** để tải CSV hoặc JSON.

## Chạy trên máy

Dùng Docker Desktop và Docker Compose v2. Từ thư mục repo:

```powershell
$env:HEC_WEB_PORT = '8001'
docker compose up --build --wait
```

Mở [HEC Energy Workspace](http://127.0.0.1:8001). Trên Bash, chạy `HEC_WEB_PORT=8001 docker compose up --build --wait`. Nếu dùng cổng mặc định của Compose, mở [bản web ở cổng 8000](http://127.0.0.1:8000). Stack chạy FastAPI, PostgreSQL, Eclipse Mosquitto và Modbus TCP ảo. Cổng web chỉ nghe trên loopback. Cấu hình mẫu nằm trong [.env.example](.env.example). Để dừng, chạy `docker compose down`. Lịch sử PostgreSQL được giữ trong volume.

### Chế độ phát triển

Chế độ phát triển dùng Python 3.12–3.14, uv và Node.js 24 LTS. Chạy các lệnh backend tại thư mục repo:

```sh
uv sync --locked
uv run uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Mở terminal thứ hai:

```sh
cd experiment_page
npm ci
npm run dev
```

Mở [workspace phát triển](http://127.0.0.1:5173). Chế độ này dùng SQLite và đường truyền trong tiến trình. Có thể đặt `MODBUS_PORT=15020` để khởi động endpoint Modbus TCP ảo. API tương tác ở [FastAPI Docs](http://127.0.0.1:8000/docs).

### Kiểm thử và build

Từ thư mục gốc của repo:

```sh
uv run pytest -q
uv run python deployment/verify_full.py --base-url http://127.0.0.1:8001
cd experiment_page
npm ci
npm run lint
npm run build
npm run test:e2e
```

Lệnh `verify_full.py` cần stack Docker đang chạy. Xem [báo cáo nghiệm thu](docs/VALIDATION_REPORT.md) để chạy Playwright trực tiếp trên stack Docker hoặc kiểm tra lại việc phục hồi MQTT.

Workflow [Deploy HEC demo](.github/workflows/pages.yml) xuất bản các thay đổi trên `master`. Từ `experiment_page`, dùng `npm run build:pages` rồi `npm run preview` để thử bản Pages tại máy. Bản tĩnh dùng [Pyodide](https://github.com/pyodide/pyodide/tree/0.29.5) và các tệp runtime đóng gói cùng trang.

## Chức năng hiện có

| Thành phần | Hành vi |
| --- | --- |
| Energy Simulation Engine | Một đồng hồ 5 phút, seed, 25 kịch bản, lịch sử và replay. Tổng năng lượng AC cộng từ tải phòng. Bench DC 12 V có số đo và bộ đếm riêng. |
| Digital Twin | Three.js với camera preset và orbit, chọn tầng/phòng/thiết bị, tuyến điện, X-Ray, tách tầng, heatmap và trạng thái đo. |
| Dashboard | Công suất, điện năng, phân bố phụ tải, môi trường, dự báo, bất thường, thiết bị, so sánh tối ưu và tải dữ liệu CSV/JSON. |
| Thiết bị ảo | Raspberry Pi 5 là gateway tham chiếu. Mô phỏng tập con SDM630MCT và SDM120CTM, dữ liệu môi trường và INA226. Cấu hình đầy đủ dùng MQTT, có xác thực cấu trúc bản tin, chống trùng và bộ đệm ngắt kết nối. |
| Phân tích và AI | Dự báo số, luật bất thường, EnergyMonitoring có bằng chứng, DataMate truy vấn dữ liệu qua công cụ chỉ đọc bằng tiếng Việt hoặc tiếng Anh. Có pipeline chuẩn bị QLoRA và đánh giá; ứng dụng mặc định chạy bằng phân tích xác định. |

## Tài liệu và nghiệm thu

- [Kiểm toán tài liệu và dự án tham chiếu](docs/research/REFERENCE_PROJECT_AUDIT.md)
- [Kiến trúc hệ thống, giả định mô phỏng và hợp đồng dữ liệu](docs/SYSTEM_ARCHITECTURE.md)
- [Thiết bị, AC/DC và bản đồ thanh ghi](docs/HARDWARE_SPECIFICATION.md)
- [Nguồn kiến trúc HEC, bố cục và thiết kế Digital Twin](docs/HEC_ARCHITECTURE.md)
- [Kiến trúc AI, lựa chọn mô hình, huấn luyện và đánh giá](docs/AI.md)
- [Hướng dẫn demo, kiểm thử và báo cáo nghiệm thu](docs/VALIDATION_REPORT.md)

Mọi số đọc là dữ liệu tổng hợp. Bố trí phòng, tuyến điện và tải 3D được suy luận để minh họa nghiên cứu. Cần bản vẽ và dữ liệu được cấp phép để kiểm chứng hiện trạng. Ước lượng tiết kiệm chỉ áp dụng cho các kịch bản mô phỏng. Checkpoint Qwen và adapter QLoRA chưa được huấn luyện hay đánh giá trong lần triển khai này.
