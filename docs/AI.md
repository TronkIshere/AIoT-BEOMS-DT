# Phân tích năng lượng và thử nghiệm mô hình

## Chế độ đang chạy

Ứng dụng dùng chế độ `analytical`. Quy tắc, công cụ đọc và phép tính Python chạy cùng FastAPI trên máy cục bộ. Tất cả số liệu và cảnh báo do mô phỏng cung cấp, có nguồn `SIMULATED`. Tầng, phòng và thiết bị có thể là các điểm tổng hợp trong digital twin. Số người là ước lượng của mô hình sử dụng phòng. Cờ chuyển động là một trường riêng.

| Hàm trong `ai` | Kết quả chính |
|---|---|
| `forecast(history, scope_id="hec", horizon=12)` | `status`, `method`, các `points` tính theo W, `metrics`, `estimated_energy_kwh` và bằng chứng. |
| `detect_anomalies(snapshot, history)` | Sự kiện có `id`, `scope_id`, `code`, `category`, `severity`, `timestamp`, `evidence_ids` và mẫu/cờ chất lượng hỗ trợ. |
| `assess(snapshot, anomalies)` | Kết luận theo sự kiện đã kiểm tra, mức nghiêm trọng, thông tin còn thiếu, đề nghị kiểm tra và trạng thái cần người xem. |
| `answer(question, context)` | `status`, `answer`, `plan`, `rows`, `scope_id`, `time_range` và bằng chứng. `context` nhận `snapshot`, `history`, `anomalies`, và tùy chọn `scope_id`, `allowed_scope_ids`, `anomaly_history`. |
| `recommend(snapshot, history)` | Đề nghị vận hành và `comparison` cho cùng các khoảng đo, gồm kWh đối chứng, kWh theo phương án, chênh lệch ước tính và giả định. |

`history` tăng dần theo đồng hồ mô phỏng. Năng lượng mỗi mẫu là của khoảng kết thúc tại mốc mẫu. Phép cộng ngày lấy mẫu sau 00:00 đến mốc cuối theo UTC+07:00. Trường hợp dữ liệu trùng mốc giữ một mẫu của lượt chạy hiện hành. Mẫu thiếu hoặc kém chất lượng bị loại khỏi phép tính. So sánh phạm vi và xếp hạng dùng các mốc GOOD chung. Giá trị tổng hợp có số mẫu và các mã bằng chứng tiêu biểu. Nhánh DC Lab có phạm vi riêng.

### Dự báo

Các ứng viên triển khai gồm giữ mẫu cuối, giữ cùng thời điểm hôm trước, trung bình cùng giờ của các ngày trước và hồi quy tuyến tính cục bộ cho tối đa 12 bước. Chọn phương pháp theo MAE trên các mốc hồi kiểm chung của lịch sử đã biết. Hồi kiểm ngắn dùng các mẫu GOOD trước từng mốc dự đoán. Khi chưa đủ mẫu để chọn, dự báo dùng mẫu hợp lệ cuối hoặc trả trạng thái `insufficient_data`. Đường dải trên biểu đồ biểu thị cộng trừ MAE hồi kiểm, có giới hạn dưới bằng 0. Khi chưa thể hồi kiểm, biên để trống.

Benchmark tổng hợp tách 6 ngày đầu để huấn luyện, 2 ngày để chọn phương pháp và 2 ngày cuối để chấm. Báo MAE, RMSE và WAPE cho 1, 6 và 12 bước theo chuỗi ngày học, tải điều hòa và kiểu phòng giữ riêng. Hồi quy tuyến tính thắng hồi kiểm cho một bước tải điều hòa nhưng kết quả giữ lại là 271,968 W MAE, so với 248,729 W của mẫu cuối. Mẫu cuối thắng hồi kiểm ở 8/9 tổ hợp. Random Forest là ứng viên đánh giá ngoại tuyến khi cài `scikit-learn`, chưa có kết quả trên máy này. Các số liệu trên chỉ mô tả chuỗi tổng hợp.

### Giám sát và khuyến nghị

Quy tắc tách vấn đề chất lượng, truyền thông, cảm biến, lịch vận hành và điện. Các ví dụ gồm mất mẫu, trạng thái quá hạn, môi trường lỗi, giới hạn nhu cầu, mất cân bằng dòng pha, hệ số công suất thấp, tải ngoài lịch, ngoại lệ theo trung vị và sai số so với dự báo ngày trước. Mặc định thiết lập mô phỏng dùng 230 V danh định và dải ±10%. Đề nghị vận hành dẫn chứng mẫu và yêu cầu xác minh của người phụ trách khi cần.

Bộ so sánh lấy tối đa 24 giờ gần nhất. Phương án đối chứng dùng chính các khoảng GOOD của HEC, với thời tiết, số người và tải còn lại giống nhau. Phương án dự kiến chỉ loại chiếu sáng hoặc HVAC tùy chọn tại phòng có lịch và ước lượng số người bằng 0. Hệ thống giữ các tải thiết yếu, HVAC ngoài dải tiện nghi 20–27 °C và mọi tải không đủ bằng chứng. Ước tính dùng công suất thành phần theo từng khoảng. Các ràng buộc về quán tính nhiệt, phục hồi tải hoặc biểu giá hiện nằm ngoài mô hình. Khuyến nghị có thể gồm rà soát tải chờ, tải đồng thời quanh ngưỡng nhu cầu và lịch bật thiết bị.

### DataMate

DataMate hỗ trợ các câu hỏi tiếng Việt và tiếng Anh trong phạm vi phân tích, gồm tổng kWh, đỉnh, xếp hạng, so sánh tầng, thời gian mô phỏng, chất lượng, tải HVAC, cảnh báo, dự báo ngày mai và đối chứng tiết kiệm. Ví dụ, `So sánh điện năng tầng 3 và tầng 5 trong tuần này` chọn `compare_locations` và đối chiếu cùng mốc thời gian. `Dữ liệu phòng này có đáng tin cậy không?` lấy phòng đang chọn hoặc yêu cầu làm rõ. Dữ liệu thiếu, phạm vi mơ hồ và yêu cầu ngoài tập công cụ có trạng thái riêng.

`plan_question` tạo kế hoạch, `validate_plan` kiểm tra trường, công cụ, phép tính, thực thể, quyền phạm vi và giới hạn, `execute_plan` đọc các mẫu được cấp. Kế hoạch cho phép tối đa 31 ngày, 32 dòng và hai thực thể so sánh. Tài liệu tra cứu là các mục kỹ thuật cố định có mã bằng chứng. Công cụ thực thi phép tính từ mẫu chứ không lấy kết quả số từ câu hỏi hoặc gợi ý mô hình. Lịch sử cảnh báo cần được cung cấp để trả lời câu hỏi về các sự kiện cũ. Câu hỏi điều khiển, SQL, biểu giá và câu hỏi ngoài tập mẫu trả trạng thái không hỗ trợ.

## Nguồn tham chiếu và trạng thái ứng viên

Tham chiếu cục bộ `AI-DBAQMS-MBN/train AI/docs` cung cấp mẫu điều phối công cụ có kiểu, bằng chứng, nhóm giữ lại và đánh giá theo từng tác vụ. Hai adapter dự kiến dùng chung một base khi thử nghiệm. Mỗi adapter có tập huấn luyện và thước đo riêng. Không cần tải trọng số để chạy mô phỏng.

| Ứng viên | Trạng thái |
|---|---|
| `Qwen/Qwen3-4B-Instruct-2507` | Base chính theo yêu cầu, Apache-2.0, mô hình văn bản không suy nghĩ, ngữ cảnh gốc 262.144 token. Phiên bản base và tokenizer được khóa tại `cdbee75f17c01a7cc42f958dc650907174af0554`. Quy trình thử nghiệm giới hạn prompt huấn luyện 2.048 token và kiểm tra độ dài sau tokenization. |
| `Qwen/Qwen3.5-2B` | Ứng viên đối chứng nhỏ hơn, Apache-2.0. Kiến trúc điều kiện đa phương thức cần kiểm tra runtime riêng. |
| `Qwen/Qwen3-1.7B` | Ứng viên đối chứng văn bản, Apache-2.0. Cần khóa revision và kiểm tra chat template trước khi đo. |
| `EnergyMonitoring`, `EnergyDataMate` | Bản thiết kế adapter `CANDIDATE`, chưa có trọng số hoặc kết quả. |

Qwen đã công bố các thế hệ sau Qwen3, gồm Qwen4. Ứng viên 4B bám đề bài và quy trình đánh giá base-first. [Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) · [Metadata và revision](https://huggingface.co/api/models/Qwen/Qwen3-4B-Instruct-2507) · [Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) · [Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) · [Qwen4](https://github.com/QwenLM/Qwen4)

`ai/model_registry.json` lưu nhận dạng, revision, checksum, phiên bản dữ liệu, thiết lập và trạng thái. `ai.runtime.runtime_status()` báo phân tích đang hoạt động. `ai.runtime.local_candidate()` cho phép công cụ thử nghiệm gọi một endpoint tương thích `/v1/chat/completions` có địa chỉ IP loopback, timeout và giới hạn kích thước. Kết quả kế hoạch chỉ trở thành ứng viên hợp lệ sau `validated_candidate_plan`. Backend thường dùng phân tích, và không gọi SLM theo từng tick. Tích hợp latency, đồng thời và ánh xạ PEFT sang các runtime như Ollama hoặc llama.cpp chưa được kiểm chứng.

## Tái lập kiểm tra ngoại tuyến

```powershell
python -m unittest ai.test_ai
python -m ai.datasets build artifacts/energy-dataset --seed 42 --per-card 8
python -m ai.datasets validate artifacts/energy-dataset
python -m ai.evaluation --dataset artifacts/energy-dataset --split test
python -m ai.training preflight --volume .
```

Manifest ghi seed, phiên bản, số mẫu và SHA-256 từng split. Mỗi họ tình huống hoặc họ câu hỏi thuộc một split. Tập mặc định có 80 huấn luyện, 56 validation và 56 test. Phần nhãn trạng thái, loại ý định và cảnh báo bắt nguồn từ thẻ tình huống đã định trước. Kế hoạch chi tiết DataMate và câu trả lời replay được tạo từ bộ công cụ hiện hành. Kết quả quan sát mặc định gồm 24/24 thẻ Monitoring và 32/32 thẻ DataMate qua kiểm tra replay. Tập Monitoring tĩnh có 16/16 cảnh báo đúng, 0 dương giả và 0 âm giả. Bốn chuỗi chèn lỗi kiểm tra thêm số cảnh báo sai và số giây mô phỏng từ lúc chèn đến cảnh báo đầu tiên. Độ đúng và độ trễ trên dữ liệu HEC thực tế vẫn cần đánh giá.

## Phân luồng huấn luyện ngoài máy hiện tại

Preflight cục bộ ghi nhận Python 3.13.3, khoảng 29,6 GiB trống trên ổ dự án tại thời điểm đo và không có Torch, Transformers, PEFT hoặc thiết bị CUDA được xác nhận. Cấu hình máy dự án mô tả RX 5500M 4 GB. Thử nghiệm QLoRA NF4 được thiết kế cho phiên Python 3.11/3.12 có GPU NVIDIA CUDA, ví dụ Kaggle/Colab có GPU và dung lượng cache phù hợp. Dùng thư mục làm việc riêng chứa `ai/` cùng bộ dữ liệu đã xác minh.

1. Cài `ai/requirements-training.txt` trong phiên GPU riêng và chạy `python -m ai.training preflight --volume .`. Xem dung lượng ổ cache mô hình, CUDA, VRAM và phiên bản thực tế. Cấu hình dùng micro-batch 1, tích lũy 8, rank 16, alpha 32, dropout 0,05, checkpointing gradient và một epoch thử nghiệm. Tập mẫu hiện là dữ liệu kiểm tra kỹ thuật nhỏ; cần tập chuyên gia chấm độc lập trước khi bật adapter.
2. Chạy baseline phân tích rồi đo base có kế hoạch cấu trúc và base có tài liệu truy xuất trên cùng bộ chia validation. Khi cache chưa có base đã khóa, người vận hành thêm `--allow-download` trong phiên GPU cho lần chạy chủ động đầu tiên.

   ```bash
   python -m ai.training infer datamate artifacts/energy-dataset artifacts/base.jsonl --split validation --allow-download
   python -m ai.training infer datamate artifacts/energy-dataset artifacts/base-retrieval.jsonl --split validation --retrieval
   python -m ai.evaluation --dataset artifacts/energy-dataset --split validation --suite language --predictions artifacts/base.jsonl
   python -m ai.evaluation --dataset artifacts/energy-dataset --split validation --suite language --predictions artifacts/base-retrieval.jsonl
   ```

3. Khi kết quả cho thấy một nhóm lỗi lặp lại, thử riêng adapter tương ứng. `train` chỉ đọc train và validation, mask phần prompt khỏi loss, lưu độ dài token thực tế và dừng nếu mẫu vượt giới hạn cấu hình. Thay `monitoring` bằng `datamate` và dùng thư mục khác cho tác vụ còn lại.

   ```bash
   python -m ai.training train monitoring artifacts/energy-dataset artifacts/monitoring-run
   python -m ai.training infer monitoring artifacts/energy-dataset artifacts/monitoring-test.jsonl --split test --adapter artifacts/monitoring-run/adapter
   python -m ai.evaluation --dataset artifacts/energy-dataset --split test --suite language --predictions artifacts/monitoring-test.jsonl
   python -m ai.training export artifacts/monitoring-run/adapter artifacts/monitoring-export
   ```

4. Đo lại base trên cùng tập test, lưu độ trễ và bộ nhớ từ JSONL, và đánh giá riêng lỗi grounding, abstention cùng phạm vi điều khiển. Soát thủ công đề nghị vận hành và trường hợp thiếu dữ liệu. `export` ghi adapter PEFT, checksum SHA-256 và bản ghi registry ở trạng thái `CANDIDATE`. Chạy smoke test với từng adapter đã xác minh checksum và đúng revision base/tokenizer trên môi trường nhận trước khi đưa vào xét duyệt kích hoạt.
