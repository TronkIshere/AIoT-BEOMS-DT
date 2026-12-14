from collections import defaultdict
from datetime import timedelta

from .common import (
    BUILDING,
    MODE,
    SOURCE,
    cadence,
    current_history,
    evidence,
    good,
    instant,
    number,
    readings,
    stamp,
)


def recommend(snapshot, history):
    comparison = None
    recommendations = []
    limit = snapshot.get("demand_limit_w")
    scopes = readings(snapshot)
    main = scopes.get(BUILDING, {})
    if good(main, "active_power_w") and number(limit) and limit > 0 and main["active_power_w"] >= 0.9 * limit:
        recommendations.append(
            {
                "code": "review_peak_overlap",
                "scope_id": BUILDING,
                "message": "Rà soát phụ tải đang vận hành đồng thời quanh ngưỡng nhu cầu.",
                "evidence_ids": [evidence(snapshot, main, "active_power_w")["id"]],
            }
        )
    for row in scopes.values():
        standby = (row.get("loads") or {}).get("standby")
        if row.get("kind") == "room" and row.get("quality") == "GOOD" and number(standby) and standby >= 150:
            recommendations.append(
                {
                    "code": "review_standby",
                    "scope_id": row["id"],
                    "message": "Xác minh các tải chờ có thể tắt theo quy trình vận hành.",
                    "evidence_ids": [evidence(snapshot, row, "loads")["id"]],
                }
            )

    series = current_history(snapshot, history)
    end = instant(snapshot.get("timestamp"))
    if series:
        series = [row for row in series if instant(row["timestamp"]) > end - timedelta(hours=24)]
    step = cadence([instant(row["timestamp"]) for row in series], snapshot)
    eligible = defaultdict(lambda: {"energy": 0.0, "evidence": []})
    totals = []
    if step:
        for item in series:
            rows = readings(item)
            meter = rows.get(BUILDING, {})
            if not good(meter, "interval_energy_kwh") or meter["interval_energy_kwh"] <= 0:
                continue
            possible = []
            for row in rows.values():
                if (
                    row.get("kind") != "room"
                    or row.get("scheduled_occupancy") != 0
                    or not good(row, "estimated_occupancy")
                    or row["estimated_occupancy"] != 0
                    or not good(row, "active_power_w")
                    or row.get("room_kind") in {"parking", "corridor", "electrical", "services"}
                ):
                    continue
                required = row.get("required_loads") or []
                for field in ("lighting", "hvac"):
                    power = (row.get("loads") or {}).get(field)
                    if field in required or not number(power) or not 0 < power <= row["active_power_w"]:
                        continue
                    if field == "hvac" and (
                        not good(row, "temperature_c") or not 20 <= row["temperature_c"] <= 27
                    ):
                        continue
                    possible.append((row, field, power * step.total_seconds() / 3_600_000))
            savings = sum(energy for _, _, energy in possible)
            if savings > meter["interval_energy_kwh"]:
                continue
            for row, field, energy in possible:
                bucket = eligible[(row["id"], field)]
                bucket["energy"] += energy
                bucket["evidence"].extend(
                    evidence(item, row, name)["id"]
                    for name in ("loads", "scheduled_occupancy", "estimated_occupancy")
                )
                if field == "hvac":
                    bucket["evidence"].append(evidence(item, row, "temperature_c")["id"])
            totals.append(
                (
                    item,
                    meter["interval_energy_kwh"],
                    savings,
                    evidence(item, meter, "interval_energy_kwh")["id"],
                )
            )

    if totals:
        baseline = sum(energy for _, energy, _, _ in totals)
        savings = sum(energy for _, _, energy, _ in totals)
        comparison = {
            "type": "matched_interval_counterfactual",
            "baseline_kwh": round(baseline, 6),
            "optimized_kwh": round(baseline - savings, 6),
            "estimated_savings_kwh": round(savings, 6),
            "estimated_savings_pct": round(100 * savings / baseline, 3),
            "valid_intervals": len(totals),
            "examined_intervals": len(series),
            "time_range": {
                "start": stamp(instant(totals[0][0]["timestamp"]) - step),
                "end": totals[-1][0]["timestamp"],
            },
            "provenance": SOURCE,
            "evidence_ids": [row[3] for row in totals[-12:]],
            "assumptions": [
                "Đối chứng giữ nguyên các khoảng đo, điều kiện thời tiết, sử dụng phòng và tải còn lại.",
                "Chỉ trừ tải chiếu sáng hoặc HVAC tùy chọn khi cả lịch và ước lượng số người đều bằng 0; HVAC chỉ xét trong 20–27 °C.",
                "Tính công suất trung bình mỗi khoảng theo tải quan sát; mô hình không ước tính quán tính nhiệt, tải hồi phục hoặc giá điện.",
            ],
        }
    for (scope, field), bucket in sorted(eligible.items(), key=lambda item: -item[1]["energy"])[:12]:
        recommendations.append(
            {
                "code": f"review_{field}_schedule",
                "scope_id": scope,
                "message": "Xác minh cơ hội giảm chiếu sáng ngoài lịch."
                if field == "lighting"
                else "Xác minh cơ hội điều chỉnh lịch HVAC.",
                "estimated_savings_kwh": round(bucket["energy"], 6),
                "evidence_ids": bucket["evidence"][-12:],
            }
        )
    return {
        "mode": MODE,
        "scope_id": BUILDING,
        "provenance": SOURCE,
        "recommendations": recommendations[:32],
        "comparison": comparison,
        "status": "ok" if comparison else "insufficient_data",
    }
