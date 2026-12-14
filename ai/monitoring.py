from datetime import timedelta
from functools import partial
from statistics import median

from .common import BUILDING, MODE, SOURCE, evidence, good, instant, number, readings

SEVERITY = {"none": 0, "low": 1, "medium": 2, "high": 3}
REVIEW = {
    "communication_fault": "Kiểm tra đường truyền và bản ghi lấy mẫu trước khi sử dụng số liệu.",
    "data_quality_fault": "Đối chiếu bản ghi gốc, đồng hồ và cờ chất lượng của mẫu.",
    "sensor_fault": "Đối chiếu mẫu với thiết bị tham chiếu và hồ sơ hiệu chuẩn.",
    "operational_anomaly": "Đối chiếu lịch sử đặt phòng và xác nhận nhu cầu vận hành với người phụ trách.",
    "electrical_anomaly": "Đề nghị kỹ thuật viên có thẩm quyền kiểm tra số đo và cấu hình ngưỡng mô phỏng.",
}


def detect_anomalies(snapshot, history):
    events = []
    timestamp = instant(snapshot.get("timestamp"))
    if timestamp is None:
        return events
    prior = []
    for item in history[-310:]:
        time = instant(item.get("timestamp"))
        if time is not None and time < timestamp and item.get("run_id") == snapshot.get("run_id"):
            prior.append((time, item, readings(item)))
    rolling = [
        (item, measurements)
        for time, item, measurements in prior[-12:]
        if timestamp - time <= timedelta(hours=2)
    ]
    previous_day = next(
        (item for time, item, _ in reversed(prior) if timestamp - time == timedelta(days=1)), None
    )
    received = instant(snapshot.get("received_at"))

    def report(row, code, category, severity, message, *sources, expected=None):
        entries = list(sources)
        events.append(
            {
                "id": f"anomaly:{snapshot['timestamp']}:{row['id']}:{code}",
                "scope_id": row["id"],
                "timestamp": snapshot["timestamp"],
                "code": code,
                "category": category,
                "severity": severity,
                "message": message,
                "evidence": entries,
                "evidence_ids": [entry["id"] for entry in entries],
                "expected": expected,
                "provenance": SOURCE,
            }
        )

    for row in snapshot.get("readings", []):
        fact = partial(evidence, snapshot, row)

        quality = row.get("quality")
        if quality == "STALE":
            report(
                row,
                "stale_telemetry",
                "communication_fault",
                "medium",
                "Mẫu được đánh dấu quá hạn.",
                fact("quality"),
            )
        elif quality == "MISSING":
            report(
                row,
                "missing_telemetry",
                "data_quality_fault",
                "medium",
                "Thiếu mẫu đo; chưa xác định nguyên nhân.",
                fact("quality"),
            )
        elif quality == "INVALID":
            report(
                row,
                "invalid_telemetry",
                "sensor_fault",
                "medium",
                "Mẫu bị đánh dấu không hợp lệ.",
                fact("quality"),
            )
        elif quality == "SUSPECT":
            report(
                row,
                "suspect_telemetry",
                "data_quality_fault",
                "low",
                "Mẫu được đánh dấu cần xác minh.",
                fact("quality"),
            )
        environment_quality = row.get("environment_quality")
        if row.get("kind") == "room" and environment_quality in {"MISSING", "STALE", "INVALID"}:
            category = "sensor_fault" if environment_quality != "MISSING" else "data_quality_fault"
            report(
                row,
                f"{environment_quality.lower()}_environment",
                category,
                "medium",
                f"Cờ chất lượng môi trường là {environment_quality}.",
                fact("environment_quality"),
                fact("temperature_c"),
            )
        if quality != "GOOD":
            continue
        if row["id"] == BUILDING and received is not None and received - timestamp > timedelta(minutes=5):
            transport = {**row, "received_at": snapshot["received_at"], "timestamp": snapshot["timestamp"]}
            report(
                row,
                "delayed_transport",
                "communication_fault",
                "medium",
                "Mẫu đến muộn hơn 5 phút mô phỏng.",
                evidence(snapshot, transport, "timestamp"),
                evidence(snapshot, transport, "received_at"),
            )
        for field, lower, upper in (
            ("temperature_c", -10, 65),
            ("humidity_pct", 0, 100),
            ("illuminance_lux", 0, 200_000),
        ):
            if good(row, field) and not lower <= row[field] <= upper:
                report(
                    row,
                    f"invalid_{field}",
                    "sensor_fault",
                    "medium",
                    "Giá trị nằm ngoài miền kiểm tra của cảm biến mô phỏng.",
                    fact(field),
                    expected={"min": lower, "max": upper},
                )

        if row.get("domain") != "AC" or not good(row, "active_power_w"):
            continue
        power = row["active_power_w"]
        nominal = row.get("nominal_voltage_v")
        nominal = nominal if number(nominal) and nominal > 0 else 230
        if good(row, "voltage_v") and not nominal * 0.9 <= row["voltage_v"] <= nominal * 1.1:
            report(
                row,
                "voltage_deviation",
                "electrical_anomaly",
                "high",
                "Điện áp lệch quá 10% ngưỡng danh định mô phỏng.",
                fact("voltage_v"),
                expected={"nominal": nominal},
            )
        if good(row, "frequency_hz") and not 49 <= row["frequency_hz"] <= 51:
            report(
                row,
                "frequency_deviation",
                "electrical_anomaly",
                "medium",
                "Tần số nằm ngoài dải kiểm tra mô phỏng.",
                fact("frequency_hz"),
                expected={"min": 49, "max": 51},
            )
        if power >= 100 and good(row, "power_factor") and row["power_factor"] < 0.8:
            report(
                row,
                "low_power_factor",
                "electrical_anomaly",
                "medium",
                "Hệ số công suất dưới ngưỡng mô phỏng 0,8.",
                fact("power_factor"),
                fact("active_power_w"),
                expected={"min": 0.8},
            )
        if (
            row["id"] == BUILDING
            and number(snapshot.get("demand_limit_w"))
            and power > snapshot["demand_limit_w"]
        ):
            report(
                row,
                "demand_limit_exceeded",
                "electrical_anomaly",
                "high",
                "Công suất HEC vượt ngưỡng nhu cầu cấu hình.",
                fact("active_power_w"),
                evidence(snapshot, {**row, "demand_limit_w": snapshot["demand_limit_w"]}, "demand_limit_w"),
                expected={"max": snapshot["demand_limit_w"]},
            )
        phases = row.get("phase_current_a") or []
        if len(phases) == 3 and all(number(phase) and phase >= 0 for phase in phases) and sum(phases) >= 3:
            mean_current = sum(phases) / 3
            if max(abs(phase - mean_current) for phase in phases) > 0.2 * mean_current:
                report(
                    row,
                    "current_imbalance",
                    "electrical_anomaly",
                    "medium",
                    "Dòng ba pha lệch quá 20% so với giá trị trung bình.",
                    fact("phase_current_a"),
                    expected={"mean_current_a": mean_current},
                )

        loads = row.get("loads") or {}
        if (
            row.get("kind") == "room"
            and row.get("scheduled_occupancy") == 0
            and row.get("room_kind") not in {"parking", "corridor", "electrical", "services"}
        ):
            if good(row, "estimated_occupancy") and row["estimated_occupancy"] > 0:
                report(
                    row,
                    "estimated_occupancy_outside_schedule",
                    "operational_anomaly",
                    "low",
                    "Ước lượng có người ngoài giờ đã lên lịch.",
                    fact("estimated_occupancy"),
                    fact("scheduled_occupancy"),
                )
            for load in ("hvac", "lighting"):
                if number(loads.get(load)) and loads[load] >= 100 and row.get("estimated_occupancy") == 0:
                    report(
                        row,
                        f"{load}_outside_schedule",
                        "operational_anomaly",
                        "medium",
                        f"Phát hiện tải {'điều hòa' if load == 'hvac' else 'chiếu sáng'} khi lịch ghi nhận sức chứa bằng 0.",
                        fact("loads"),
                        fact("scheduled_occupancy"),
                        fact("estimated_occupancy"),
                    )

        if row.get("kind") not in {"building", "floor", "room"}:
            continue
        samples = []
        for item, scopes in rolling:
            old = scopes.get(row["id"], {})
            if good(old, "active_power_w") and old.get("scheduled_occupancy") == row.get(
                "scheduled_occupancy"
            ):
                samples.append((item, old))
        if len(samples) >= 6:
            center = median(old["active_power_w"] for _, old in samples)
            deviation = median(abs(old["active_power_w"] - center) for _, old in samples)
            if abs(power - center) > max(150, 0.35 * center, 6 * deviation):
                report(
                    row,
                    "rolling_power_deviation",
                    "operational_anomaly",
                    "medium",
                    "Công suất lệch khỏi dải lịch sử gần.",
                    fact("active_power_w"),
                    *(evidence(item, old, "active_power_w") for item, old in samples),
                    expected={"median_w": center, "mad_w": deviation},
                )
        if previous_day and row["id"] == BUILDING:
            seasonal = readings(previous_day).get(row["id"], {})
            if good(seasonal, "active_power_w") and seasonal.get("scheduled_occupancy") == row.get(
                "scheduled_occupancy"
            ):
                predicted = seasonal["active_power_w"]
                if abs(power - predicted) > max(1000, predicted * 0.5):
                    report(
                        row,
                        "seasonal_forecast_residual",
                        "operational_anomaly",
                        "low",
                        "Công suất lệch khỏi dự báo cùng thời điểm của ngày trước.",
                        fact("active_power_w"),
                        evidence(previous_day, seasonal, "active_power_w"),
                        expected={"predicted_w": predicted},
                    )
    return sorted(events, key=lambda item: (-SEVERITY[item["severity"]], item["scope_id"], item["code"]))


def assess(snapshot, anomalies):
    measurement = readings(snapshot).get(BUILDING, {})
    events = anomalies[:40]
    has_data = good(measurement, "active_power_w")
    findings = [
        {"message": item["message"], "scope_id": item["scope_id"], "evidence_ids": item["evidence_ids"]}
        for item in events
    ]
    if not findings and has_data:
        facts = [evidence(snapshot, measurement, name)["id"] for name in ("active_power_w", "quality")]
        findings.append(
            {
                "message": "Mẫu HEC có chất lượng GOOD; bộ quy tắc hiện tại không phát hiện sự kiện.",
                "scope_id": BUILDING,
                "evidence_ids": facts,
            }
        )
    severity = max((item["severity"] for item in events), key=SEVERITY.__getitem__, default="none")
    missing = [] if has_data else ["Mẫu công suất HEC có chất lượng GOOD."]
    if events:
        missing.append("Đối chứng hiện trường hoặc xác nhận vận hành cho các sự kiện nghi vấn.")
    categories = {event["category"] for event in events}
    return {
        "assessment_id": f"assessment:{snapshot.get('timestamp', 'unknown')}:{BUILDING}",
        "scope_id": BUILDING,
        "status": "attention" if events else "normal" if has_data else "insufficient_data",
        "severity": severity,
        "findings": findings,
        "evidence_ids": sorted({key for item in findings for key in item["evidence_ids"]}),
        "possible_causes": [],
        "missing_information": missing,
        "recommendations": [
            {
                "message": REVIEW[category],
                "evidence_ids": sorted(
                    {
                        item
                        for event in events
                        if event["category"] == category
                        for item in event["evidence_ids"]
                    }
                ),
            }
            for category in sorted(categories)
        ],
        "uncertainty": "high" if missing else "limited_to_simulated_rules",
        "needs_human_review": bool(missing),
        "mode": MODE,
        "provenance": SOURCE,
    }
