# AIoT-BEOMS-DT

- Dùng skill `ponytail:ponytail` ở mức Full theo mặc định cho các tác vụ code trong repo. Đọc phần code liên quan và nơi gọi trước khi sửa. Ưu tiên thay đổi nhỏ nhất đáp ứng đủ yêu cầu, tái sử dụng code sẵn có và giữ validation, xử lý lỗi, khả năng tương thích.
- Dùng Context Mode khi phân tích log dài, kết quả test hoặc nhiều tệp. Chỉ đưa lỗi, vị trí và số liệu cần thiết vào chat.
- Khi đã có mã nguồn, dùng các lệnh kiểm tra có sẵn trong repo hoặc CI. Chạy lint, kiểm tra kiểu và test liên quan nếu dự án có cấu hình tương ứng. Chạy bộ test rộng hơn khi thay đổi ảnh hưởng nhiều thành phần hoặc giao diện dùng chung. Báo rõ những kiểm tra chưa chạy được cùng lý do.
- Dùng `ponytail:ponytail-review` khi được yêu cầu review. Kiểm tra cả phần code liên quan và ưu tiên các lỗi có thể làm sai hành vi, mất dữ liệu hoặc gây hồi quy.
