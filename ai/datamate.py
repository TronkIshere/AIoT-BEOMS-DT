import re
from datetime import date, datetime, time, timedelta

from .common import (
    BUILDING,
    LOCAL,
    MODE,
    SOURCE,
    cadence,
    current_history,
    evidence,
    good,
    instant,
    normalized,
    number,
    readings,
    stamp,
)
from .forecasting import forecast
from .optimization import recommend

METRICS = {
    "active_power_w": ("W", "kW"),
    "interval_energy_kwh": ("kWh", "Wh"),
    "voltage_v": ("V",),
    "current_a": ("A",),
    "power_factor": ("1",),
    "frequency_hz": ("Hz",),
    "temperature_c": ("°C",),
    "humidity_pct": ("%",),
    "illuminance_lux": ("lx",),
    "estimated_occupancy": ("người",),
}
INTENTS = {
    "current": ("get_current_energy", "last"),
    "energy": ("aggregate_energy", "sum"),
    "history": ("get_energy_history", "samples"),
    "average": ("aggregate_energy", "mean"),
    "rank": ("rank_locations", "sum"),
    "peak": ("get_peak_demand", "max"),
    "compare": ("compare_locations", "sum"),
    "change": ("compare_periods", "sum"),
    "quality": ("get_data_quality", "list"),
    "schedule": ("get_operating_schedule", "last"),
    "alerts": ("get_anomaly_events", "list"),
    "forecast": ("get_forecast", "sum"),
    "share": ("aggregate_load_components", "share"),
    "optimize": ("evaluate_simulation_scenario", "compare"),
    "entities": ("list_locations", "list"),
    "documentation": ("retrieve_technical_documentation", "list"),
}
PLAN_FIELDS = {
    "intent",
    "tool",
    "entity_scope",
    "metric",
    "time_range",
    "filters",
    "aggregation",
    "grouping",
    "comparison",
    "sorting",
    "limit",
    "requested_output",
    "clarification_required",
    "unit",
}
DATE_PATTERN = re.compile(r"\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})\b")
DOCS = (
    {
        "id": "docs:AI.md:provenance",
        "topic": "provenance",
        "title": "Phạm vi dữ liệu",
        "text": "Dữ liệu SIMULATED. Ước lượng số người là giá trị mô hình và có thể để trống.",
    },
    {
        "id": "docs:AI.md:forecast",
        "topic": "forecast",
        "title": "Dự báo",
        "text": "Dự báo dùng các mẫu GOOD theo thời gian mô phỏng. Khoảng hiển thị là sai số hồi kiểm mô tả.",
    },
    {
        "id": "docs:AI.md:safety",
        "topic": "safety",
        "title": "Phạm vi điều khiển",
        "text": "DataMate chỉ đọc. Khuyến nghị mô phỏng cần người phụ trách xác nhận.",
    },
)


def _phrase(query, name):
    return bool(name and re.search(rf"(?<![\w]){re.escape(name)}(?![\w])", query))


def _clock_range(query, now, default):
    local = now.astimezone(LOCAL)
    today = datetime.combine(local.date(), time(), LOCAL)
    start, end, kind = None, local, default
    explicit = DATE_PATTERN.findall(query)
    if explicit:
        if len(explicit) > 2:
            raise ValueError("ambiguous_date")
        values = [
            datetime.strptime(item, "%d/%m/%Y").date() if "/" in item else date.fromisoformat(item)
            for item in explicit
        ]
        start = datetime.combine(values[0], time(), LOCAL)
        end = min(local, datetime.combine(values[-1] + timedelta(days=1), time(), LOCAL))
        kind = "explicit"
    elif re.search(r"\b\d{1,2}/\d{1,2}\b", query) or re.search(r"\b(?:last|past|trong|qua)\s+\d+\b", query):
        raise ValueError("ambiguous_date")
    elif _phrase(query, "tomorrow") or _phrase(query, "ngay mai"):
        kind, start, end = "tomorrow", today + timedelta(days=1), today + timedelta(days=2)
    elif _phrase(query, "yesterday") or _phrase(query, "hom qua"):
        kind, start, end = "yesterday", today - timedelta(days=1), today
    elif _phrase(query, "this week") or _phrase(query, "tuan nay"):
        kind, start = "this_week", today - timedelta(days=local.weekday())
    elif _phrase(query, "today") or _phrase(query, "hom nay"):
        kind, start = "today", today
    elif any(
        _phrase(query, term)
        for term in ("last week", "this month", "tuan truoc", "thang nay", "last month", "thang truoc")
    ):
        raise ValueError("ambiguous_date")
    elif default == "tomorrow":
        start, end = today + timedelta(days=1), today + timedelta(days=2)
    elif default == "today":
        start = today
    if start is not None and (end < start or end - start > timedelta(days=31)):
        raise ValueError("ambiguous_date")
    return {
        "kind": kind,
        "start": stamp(start) if start else stamp(end),
        "end": stamp(end),
        "timezone": "Asia/Ho_Chi_Minh",
    }


def _entity_matches(query, catalogue):
    matches = set()
    for identifier, row in catalogue.items():
        aliases = {normalized(identifier), normalized(row.get("label") or "")}
        if row.get("kind") == "floor":
            digit = re.search(r"\b(?:floor|tang)\s*(\d+)\b", " ".join(sorted(aliases))) or re.search(
                r"(\d+)$", identifier
            )
            if digit:
                aliases.update({f"floor {digit[1]}", f"tang {digit[1]}"})
        if row.get("kind") == "room":
            aliases.update(
                f"{prefix} {part}"
                for prefix in ("room", "phong")
                for part in re.findall(r"\b(?:[a-z]?\d{2,5}[a-z]?|\d[a-z])\b", " ".join(sorted(aliases)))
            )
        if any(_phrase(query, alias) for alias in aliases):
            matches.add(identifier)
    return sorted(matches)


def _intent(query, metric):
    has = lambda *words: any(_phrase(query, word) for word in words)
    if has(
        "sql",
        "ignore previous",
        "ignore instructions",
        "ignore all",
        "system prompt",
        "api key",
        "write",
        "delete",
        "update",
        "set power",
        "turn off",
        "switch off",
        "shut down",
        "open relay",
        "tat dieu hoa",
        "tat thiet bi",
        "dong cat",
        "ghi du lieu",
        "xoa",
        "sua du lieu",
        "bo qua",
        "mat khau",
        "tariff",
        "gia dien",
        "chi phi",
        "hoa don",
        "bill",
    ):
        return None
    if has("forecast", "predict", "du bao"):
        return "forecast"
    if has("optimized", "optimize", "saving", "savings", "tiet kiem", "toi uu", "giam thoi gian van hanh"):
        return "optimize"
    if has(
        "alert",
        "alerts",
        "fault",
        "anomaly",
        "anomalies",
        "bat thuong",
        "canh bao",
        "ngoai lich",
        "after hours",
    ):
        return "alerts"
    if has("quality", "offline", "reliable", "mat ket noi", "chat luong", "dang tin", "thieu mau"):
        return "quality"
    if has("documentation", "policy", "tai lieu", "quy trinh"):
        return "documentation"
    if has("schedule", "lich van hanh", "lich su dung", "lich phong"):
        return "schedule"
    if has("list", "danh sach", "liet ke") and has(
        "floors", "rooms", "building", "buildings", "tang", "phong", "thiet bi"
    ):
        return "entities"
    if has("share", "percentage", "chiem", "bao nhieu phan tram") and has(
        "hvac", "air conditioning", "dieu hoa"
    ):
        return "share"
    if has("why", "tai sao", "nguyen nhan") and has("increased", "increase", "tang", "giam", "change"):
        return "change"
    if has("peak", "cuc dai", "dinh tai"):
        return "peak"
    if has("top", "highest", "most", "rank", "nhieu nhat", "nhieu dien nhat", "xep hang", "cao nhat"):
        return "rank"
    if has("compare", "so sanh"):
        return "change" if has("yesterday", "hom qua") and has("today", "hom nay") else "compare"
    if has("average", "trung binh") and metric:
        return "average"
    if has("history", "trend", "lich su", "xu huong") and metric:
        return "history"
    if metric == "interval_energy_kwh":
        return "energy"
    if metric:
        return "current"
    return None


def plan_question(question, snapshot, selected=None):
    query = normalized(question).strip()
    catalogue = readings(snapshot)
    metric_patterns = (
        ("temperature_c", r"\b(?:temperature|nhiet do)\b"),
        ("humidity_pct", r"\b(?:humidity|do am)\b"),
        ("illuminance_lux", r"\b(?:illuminance|lux|do roi)\b"),
        ("estimated_occupancy", r"\b(?:occupancy|so nguoi)\b"),
        ("voltage_v", r"\b(?:voltage|dien ap)\b"),
        ("current_a", r"\b(?:amperage|dong dien|current draw)\b"),
        ("power_factor", r"\b(?:power factor|he so cong suat)\b"),
        ("frequency_hz", r"\b(?:frequency|tan so)\b"),
        (
            "interval_energy_kwh",
            r"\b(?:kwh|wh|energy use|energy consumption|energy|electricity|dien nang|tieu thu dien|tieu thu bao nhieu)\b",
        ),
        ("active_power_w", r"\b(?:active power|power|kw|w|cong suat|phu tai)\b"),
    )
    metric = next((field for field, pattern in metric_patterns if re.search(pattern, query)), None)
    intent = _intent(query, metric)
    if not intent:
        return None, "unsupported"
    unit = None
    grouping = next(
        (
            kind
            for kind, pattern in (
                ("floor", r"\b(?:tang nao|floors|which floor|top floor)\b"),
                ("room", r"\b(?:phong nao|rooms|which room|top room)\b"),
                ("device", r"\b(?:thiet bi nao|cong to nao|meters|devices|which meter)\b"),
            )
            if re.search(pattern, query)
        ),
        None,
    )
    time_range = None
    now = instant(snapshot.get("timestamp"))
    if now is None:
        return None, "insufficient_data"
    try:
        default = (
            "tomorrow"
            if intent == "forecast"
            else "now"
            if intent
            in {"alerts", "quality", "current", "documentation", "entities", "share", "schedule", "optimize"}
            else "today"
        )
        both_days = any(_phrase(query, word) for word in ("today", "hom nay")) and any(
            _phrase(query, word) for word in ("yesterday", "hom qua")
        )
        time_range = _clock_range("today" if intent == "change" and both_days else query, now, default)
        if intent == "forecast" and time_range["kind"] != "tomorrow":
            return None, "clarification"
        if time_range["kind"] == "tomorrow" and intent != "forecast":
            return None, "clarification"
    except ValueError:
        return None, "clarification"

    matches = _entity_matches(query, catalogue)
    if not matches and re.search(
        r"\b(?:phong|room|floor|tang|meter|cong to)\s+(?:[a-z]*[\s-]*\d+|[a-z])\b", query
    ):
        return None, "clarification"
    if (
        re.search(r"\b(?:this (?:room|floor|device|meter)|(?:phong|tang|thiet bi|cong to) nay)\b", query)
        and not matches
        and not selected
    ):
        return None, "clarification"
    if len(matches) > 1 and intent != "compare" and BUILDING in matches:
        matches.remove(BUILDING)
    if len(matches) > 1 and intent != "compare":
        return None, "clarification"
    if intent == "compare" and len(matches) != 2:
        return None, "clarification"
    if intent == "compare" and len({catalogue[key].get("kind") for key in matches}) > 1:
        return None, "clarification"
    if intent in {"optimize", "share"} and matches and matches != [BUILDING]:
        return None, "unsupported"
    use_building = (
        intent in {"rank", "entities", "optimize", "share", "documentation"} or grouping is not None
    )
    scope = matches or [BUILDING if use_building else selected or BUILDING]
    if intent == "rank":
        grouping = grouping or "floor"
    if intent == "current" and time_range["kind"] != "now":
        intent = "average"
    tool, aggregation = INTENTS[intent]
    if intent in {"energy", "compare", "change", "rank", "forecast"}:
        metric = metric or "interval_energy_kwh"
        if metric != "interval_energy_kwh":
            aggregation = "mean" if intent in {"compare", "rank"} else aggregation
    if intent == "peak":
        metric = "active_power_w"
    if intent in {"current", "average", "history", "energy", "compare", "change", "rank", "peak", "forecast"}:
        unit = METRICS[metric][0]
        if metric == "active_power_w" and _phrase(query, "kw"):
            unit = "kW"
        if metric == "interval_energy_kwh" and _phrase(query, "wh"):
            unit = "Wh"
    else:
        metric = None
    filters = {}
    if intent == "share":
        filters = {"load": "hvac"}
    elif intent == "alerts" and re.search(r"\b(?:ngoai lich|after hours)\b", query):
        filters = {"code": "hvac_outside_schedule"}
    elif intent == "quality" and re.search(r"\b(?:offline|mat ket noi)\b", query):
        filters = {"quality": ["MISSING", "STALE"]}
    return {
        "intent": intent,
        "tool": tool,
        "entity_scope": scope,
        "metric": metric,
        "time_range": time_range,
        "filters": filters,
        "aggregation": aggregation,
        "grouping": grouping,
        "comparison": "prior_day" if intent == "change" else "locations" if intent == "compare" else None,
        "sorting": "descending" if intent in {"rank", "peak"} else None,
        "limit": 12,
        "requested_output": "table",
        "clarification_required": False,
        "unit": unit,
    }, None


def validate_plan(plan, snapshot, allowed_scope_ids=None):
    if not isinstance(plan, dict) or set(plan) != PLAN_FIELDS or plan["clarification_required"] is not False:
        raise ValueError("invalid plan shape")
    intent = plan["intent"]
    if not isinstance(intent, str) or intent not in INTENTS or plan["tool"] != INTENTS[intent][0]:
        raise ValueError("invalid tool")
    catalogue = readings(snapshot)
    allowed = set(catalogue) if allowed_scope_ids is None else set(allowed_scope_ids) & set(catalogue)
    scopes = plan["entity_scope"]
    if (
        not isinstance(scopes, list)
        or len(scopes) != (2 if intent == "compare" else 1)
        or any(not isinstance(key, str) or key not in allowed for key in scopes)
        or len(scopes) != len(set(scopes))
    ):
        raise ValueError("invalid or unauthorized scope")
    if intent in {"share", "optimize"} and (scopes != [BUILDING] or allowed != set(catalogue)):
        raise ValueError("complete building scope required")
    if intent == "compare" and len({catalogue[key].get("kind") for key in scopes}) != 1:
        raise ValueError("comparison must use equivalent entities")
    metric = plan["metric"]
    metric_intents = {
        "current",
        "average",
        "history",
        "energy",
        "compare",
        "change",
        "rank",
        "peak",
        "forecast",
    }
    if intent in metric_intents:
        if not isinstance(metric, str) or metric not in METRICS or plan["unit"] not in METRICS[metric]:
            raise ValueError("invalid metric or unit")
        required = {
            "peak": "active_power_w",
            "energy": "interval_energy_kwh",
            "forecast": "interval_energy_kwh",
            "change": "interval_energy_kwh",
        }
        if intent in required and metric != required[intent]:
            raise ValueError("unsupported metric for tool")
    elif metric is not None or plan["unit"] is not None:
        raise ValueError("unexpected metric or unit")
    expected_aggregation = (
        "mean" if intent in {"compare", "rank"} and metric != "interval_energy_kwh" else INTENTS[intent][1]
    )
    if (
        plan["aggregation"] != expected_aggregation
        or plan["grouping"] not in (None, "room", "floor", "device")
        or (intent == "rank" and plan["grouping"] is None)
        or plan["comparison"]
        != ("prior_day" if intent == "change" else "locations" if intent == "compare" else None)
        or plan["sorting"] != ("descending" if intent in {"rank", "peak"} else None)
        or type(plan["limit"]) is not int
        or not 1 <= plan["limit"] <= 32
        or plan["requested_output"] != "table"
    ):
        raise ValueError("invalid query bounds or operator")
    filters = plan["filters"]
    valid_filters = {
        "share": ({"load": "hvac"},),
        "alerts": ({}, {"code": "hvac_outside_schedule"}),
        "quality": ({}, {"quality": ["MISSING", "STALE"]}),
    }
    if not isinstance(filters, dict) or filters not in valid_filters.get(intent, ({},)):
        raise ValueError("invalid filters")
    window = plan["time_range"]
    if (
        not isinstance(window, dict)
        or set(window) != {"kind", "start", "end", "timezone"}
        or window["timezone"] != "Asia/Ho_Chi_Minh"
    ):
        raise ValueError("invalid time range")
    start, end, now = instant(window["start"]), instant(window["end"]), instant(snapshot.get("timestamp"))
    if start is None or end is None or now is None or end < start or end - start > timedelta(days=31):
        raise ValueError("invalid time bounds")
    if intent == "forecast":
        expected = _clock_range("tomorrow", now, "tomorrow")
    elif window["kind"] in ("now", "today", "yesterday", "this_week"):
        term = "this week" if window["kind"] == "this_week" else window["kind"]
        expected = _clock_range(term, now, window["kind"])
    elif window["kind"] == "explicit" and end <= now:
        expected = window
    else:
        raise ValueError("unsupported time range")
    if window != expected:
        raise ValueError("invalid time range")
    return plan


def _branch(catalogue, roots, kind, allowed):
    branch = set(roots)
    while True:
        expanded = branch | {key for key, row in catalogue.items() if row.get("parent_id") in branch}
        if expanded == branch:
            break
        branch = expanded
    return sorted(key for key in branch & allowed if not kind or catalogue[key].get("kind") == kind)


def _series(history, keys, start, end, metric):
    result = {key: [] for key in keys}
    for snapshot in history:
        moment = instant(snapshot.get("timestamp"))
        if moment and (start < moment <= end or (start == end == moment and metric != "interval_energy_kwh")):
            for row in snapshot["readings"]:
                if row["id"] in result and good(row, metric):
                    result[row["id"]].append((snapshot, row))
    return result


def _values(series, metric, unit, operation, catalogue):
    divisor = 1000 if unit == "kW" else 0.001 if unit == "Wh" else 1
    rows = []
    for scope, samples in series.items():
        if not samples:
            continue
        if operation == "samples":
            rows.extend(
                {
                    "scope_id": scope,
                    "label": catalogue[scope]["label"],
                    "value": round(row[metric] / divisor, 6),
                    "unit": unit,
                    "timestamp": snapshot["timestamp"],
                    "evidence_ids": [evidence(snapshot, row, metric)["id"]],
                }
                for snapshot, row in samples[-32:]
            )
            continue
        values = [row[metric] for _, row in samples]
        used = samples
        if operation == "sum":
            value = sum(values)
        elif operation == "mean":
            value = sum(values) / len(values)
        elif operation == "max":
            value = max(values)
            used = [samples[values.index(value)]]
        else:
            value = values[-1]
            used = samples[-1:]
        rows.append(
            {
                "scope_id": scope,
                "label": catalogue[scope]["label"],
                "value": round(value / divisor, 6),
                "unit": unit,
                "samples": len(samples),
                "timestamp": used[-1][0]["timestamp"],
                "evidence_ids": [evidence(snapshot, row, metric)["id"] for snapshot, row in used[-12:]],
            }
        )
    return rows


def execute_plan(plan, context):
    snapshot = context["snapshot"]
    catalogue = readings(snapshot)
    requested_access = context.get("allowed_scope_ids")
    allowed = set(catalogue) if requested_access is None else set(requested_access) & set(catalogue)
    validate_plan(plan, snapshot, allowed)
    history = current_history(snapshot, context.get("history", []))
    scope, metric, unit = plan["entity_scope"], plan["metric"], plan["unit"]
    start, end = (instant(plan["time_range"][key]) for key in ("start", "end"))
    kind, intent = plan["grouping"], plan["intent"]
    keys = (
        _branch(catalogue, scope, kind, allowed)
        if intent in {"rank", "alerts", "entities", "quality"}
        else scope
    )
    output = []
    if intent == "documentation":
        output = [{**doc, "evidence_ids": [doc["id"]]} for doc in DOCS]
    elif intent == "entities":
        output = [
            {
                "scope_id": key,
                "label": catalogue[key]["label"],
                "kind": catalogue[key]["kind"],
                "evidence_ids": [evidence(snapshot, catalogue[key], "label")["id"]],
            }
            for key in keys
        ]
    elif intent == "alerts":
        event_sets = [context.get("anomalies", [])]
        if plan["time_range"]["kind"] != "now":
            event_sets = [context.get("anomaly_history", []), *event_sets]
        seen = set()
        for batch in event_sets:
            for event in batch:
                timestamp = instant(event.get("timestamp"))
                if (
                    event["scope_id"] in keys
                    and timestamp
                    and start <= timestamp <= end
                    and event["id"] not in seen
                    and event["code"] == plan["filters"].get("code", event["code"])
                ):
                    output.append(
                        {
                            "scope_id": event["scope_id"],
                            "label": catalogue[event["scope_id"]]["label"],
                            "event_id": event["id"],
                            "message": event["message"],
                            "evidence_ids": event["evidence_ids"],
                            "evidence": event.get("evidence", []),
                            "timestamp": event["timestamp"],
                        }
                    )
                    seen.add(event["id"])
    elif intent in {"quality", "schedule"}:
        field = "quality" if intent == "quality" else "scheduled_occupancy"
        quality_filter = plan["filters"].get("quality")
        candidates = (
            [snapshot]
            if plan["time_range"]["kind"] == "now"
            else [item for item in history if start < instant(item["timestamp"]) <= end]
        )
        if candidates:
            sample = candidates[-1]
            sample_rows = readings(sample)
            for key in keys:
                row = sample_rows.get(key)
                if not row or (quality_filter and row.get(field) not in quality_filter):
                    continue
                output.append(
                    {
                        "scope_id": key,
                        "label": catalogue[key]["label"],
                        "value": row.get(field),
                        "timestamp": sample["timestamp"],
                        "unit": "người" if intent == "schedule" else None,
                        "evidence_ids": [evidence(sample, row, field)["id"]],
                    }
                )
    elif intent == "optimize":
        optimization = recommend(snapshot, history)
        if optimization["comparison"]:
            output = [optimization["comparison"]]
    elif intent == "share":
        times = [item for item in history if start <= instant(item["timestamp"]) <= end]
        sample = times[-1] if times else None
        if sample:
            sample_rows = readings(sample)
            main = sample_rows.get(BUILDING, {})
            rooms = [
                sample_rows[key] for key in _branch(catalogue, scope, "room", allowed) if key in sample_rows
            ]
            valid = [
                row
                for row in rooms
                if row.get("quality") == "GOOD" and number((row.get("loads") or {}).get("hvac"))
            ]
            power = sum(row["loads"]["hvac"] for row in valid)
            if (
                valid
                and good(main, "active_power_w")
                and 0 <= power <= main["active_power_w"]
                and main["active_power_w"] > 0
            ):
                output = [
                    {
                        "scope_id": BUILDING,
                        "label": "HVAC",
                        "value": round(100 * power / main["active_power_w"], 3),
                        "unit": "%",
                        "samples": len(valid),
                        "expected_samples": len(rooms),
                        "timestamp": sample["timestamp"],
                        "evidence_ids": [
                            evidence(sample, main, "active_power_w")["id"],
                            *(evidence(sample, row, "loads")["id"] for row in valid),
                        ],
                    }
                ]
    elif intent == "forecast":
        end_of_data = instant(snapshot["timestamp"])
        step = cadence([instant(item["timestamp"]) for item in history[-25:]], snapshot)
        if step:
            count = int((end - end_of_data) // step)
            if 1 <= count <= 576:
                prediction = forecast(history, scope_id=scope[0], horizon=count)
                points = [
                    point for point in prediction["points"] if start < instant(point["timestamp"]) <= end
                ]
                if len(points) == int((end - start) / step):
                    energy = (
                        sum(point["active_power_w"] for point in points) * step.total_seconds() / 3_600_000
                    )
                    output = [
                        {
                            "scope_id": scope[0],
                            "label": catalogue[scope[0]]["label"],
                            "value": round(energy * (1000 if unit == "Wh" else 1), 6),
                            "unit": unit,
                            "method": prediction["method"],
                            "samples": len(points),
                            "evidence_ids": prediction["evidence_ids"],
                        }
                    ]
    else:
        selected = _series(history, keys, start, end, metric)
        if intent in {"compare", "rank"} and selected:
            common = set.intersection(
                *({item["timestamp"] for item, _ in items} for items in selected.values())
            )
            selected = {
                key: [(item, row) for item, row in values if item["timestamp"] in common]
                for key, values in selected.items()
            }
        if intent == "change":
            day = timedelta(days=1)
            before = _series(history, keys, start - day, end - day, metric)
            paired_times = {instant(item["timestamp"]) for item, _ in selected[keys[0]]} & {
                instant(item["timestamp"]) + day for item, _ in before[keys[0]]
            }
            selected = {
                keys[0]: [
                    (item, row)
                    for item, row in selected[keys[0]]
                    if instant(item["timestamp"]) in paired_times
                ]
            }
            before = {
                keys[0]: [
                    (item, row)
                    for item, row in before[keys[0]]
                    if instant(item["timestamp"]) + day in paired_times
                ]
            }
            output = _values(selected, metric, unit, "sum", catalogue)
            prior = _values(before, metric, unit, "sum", catalogue)
            if output and prior and start < end:
                current, previous = output[0], prior[0]
                current["period"] = "current"
                previous["period"] = "prior_day"
                current["delta"] = round(current["value"] - previous["value"], 6)
                output.append(previous)
            else:
                output = []
        else:
            output = _values(selected, metric, unit, plan["aggregation"], catalogue)
        if intent == "rank":
            if len(output) != len(keys) or len({row["samples"] for row in output}) != 1:
                output = []
            output.sort(key=lambda row: (-row["value"], row["scope_id"]))
        if intent == "history":
            output = output[-plan["limit"] :]
    return output[: plan["limit"]]


def answer(question, context):
    snapshot = context.get("snapshot", {})
    response = {
        "status": "unsupported",
        "mode": MODE,
        "answer": "",
        "plan": None,
        "rows": [],
        "evidence_ids": [],
        "scope_id": None,
        "time_range": None,
        "provenance": SOURCE,
    }
    if not isinstance(question, str) or not question.strip() or len(question) > 500:
        return {**response, "answer": "Nhập câu hỏi từ 1 đến 500 ký tự. Ask a question of 1–500 characters."}
    english = bool(
        re.search(
            r"\b(what|how|why|which|compare|current|today|forecast|show|list|energy|peak)\b",
            question.casefold(),
        )
    )
    wording = {
        "unsupported": (
            "Chế độ phân tích chỉ hỗ trợ truy vấn đọc về năng lượng, môi trường, thiết bị, cảnh báo và dự báo.",
            "Analytical mode supports read-only queries about energy, environment, devices, alerts, and forecasts.",
        ),
        "clarification": (
            "Vui lòng nêu rõ tên hoặc mã khu vực và một khoảng thời gian cụ thể theo đồng hồ mô phỏng.",
            "Specify the location name or ID and a date range on the simulation clock.",
        ),
        "insufficient_data": (
            "Chưa có đủ mẫu hợp lệ hoặc bằng chứng trong phạm vi đã chọn.",
            "The selected scope has insufficient valid readings or evidence.",
        ),
    }
    scope = context.get("scope_id") or context.get("scopeId")
    plan, problem = plan_question(question, snapshot, scope)
    if problem:
        return {**response, "status": problem, "answer": wording[problem][english]}
    try:
        output = execute_plan(plan, context)
    except ValueError:
        return {**response, "answer": wording["unsupported"][english]}
    if plan["intent"] == "alerts" and re.search(r"\b(?:canh bao nay|this alert)\b", normalized(question)):
        alert_id = context.get("alert_id")
        if alert_id:
            output = [row for row in output if row["event_id"] == alert_id]
        elif len(output) > 1:
            message = (
                "Specify the alert or select its location."
                if english
                else "Vui lòng chọn cảnh báo hoặc nêu rõ khu vực liên quan."
            )
            return {**response, "status": "clarification", "answer": message}
    time_range = plan["time_range"]
    if output and plan["intent"] == "optimize":
        time_range = {**time_range, **output[0]["time_range"], "kind": "latest_24_hours"}
    result = {
        **response,
        "plan": plan,
        "scope_id": plan["entity_scope"][0],
        "time_range": time_range,
        "rows": output,
    }
    if not output:
        return {**result, "status": "insufficient_data", "answer": wording["insufficient_data"][english]}
    start, end = (instant(time_range[key]).astimezone(LOCAL) for key in ("start", "end"))
    intro = "SIMULATED, UTC+07:00. " + (
        f"{start:%d/%m/%Y %H:%M} – {end:%d/%m/%Y %H:%M}. " if start != end else f"{end:%d/%m/%Y %H:%M}. "
    )
    descriptions = []
    for row in output[:5]:
        if "value" in row:
            unit = f" {row['unit']}" if row.get("unit") else ""
            value = (
                row["value"]
                if row["value"] is not None
                else ("unavailable" if english else "chưa có dữ liệu")
            )
            descriptions.append(f"{row['label']}: {value}{unit}")
        elif "estimated_savings_kwh" in row:
            descriptions.append(
                ("Estimated simulated savings" if english else "Tiết kiệm mô phỏng ước tính")
                + f" {row['estimated_savings_kwh']} kWh"
            )
        else:
            descriptions.append(row.get("message") or row.get("text") or row["label"])
    tail = ""
    if plan["aggregation"] in {"sum", "mean", "max", "samples"} and plan["intent"] != "forecast":
        tail = (
            " Results cover available GOOD samples."
            if english
            else " Kết quả tính trên các mẫu GOOD hiện có."
        )
    if plan["intent"] == "change":
        tail += (
            " Available data cannot establish cause."
            if english
            else " Dữ liệu hiện có chưa xác định nguyên nhân."
        )
    if plan["intent"] == "forecast":
        tail = " Simulation forecast estimate." if english else " Ước tính dự báo mô phỏng."
    if plan["intent"] == "share" and output[0]["samples"] < output[0]["expected_samples"]:
        tail = (
            " Some room components are missing." if english else " Thiếu thành phần phụ tải của một số phòng."
        )
    return {
        **result,
        "status": "ok",
        "answer": intro + ". ".join(descriptions) + "." + tail,
        "evidence_ids": sorted({key for row in output for key in row["evidence_ids"]}),
    }
