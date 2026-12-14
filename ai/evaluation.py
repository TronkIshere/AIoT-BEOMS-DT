"""Replay held-out language cases and benchmark numerical models on synthetic series."""

import json
from argparse import ArgumentParser
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from math import sin, tau
from pathlib import Path
from random import Random
from time import perf_counter

from .common import SOURCE
from .datamate import answer, validate_plan
from .datasets import examples, fixture, load_dataset
from .forecasting import error_metrics, predictors
from .monitoring import assess, detect_anomalies


def analytical(row):
    replay = row["replay"]
    if row["task"] == "datamate":
        result = answer(replay["question"], replay["context"])
        return {key: result[key] for key in ("plan", "status")}
    snapshot = replay["snapshot"]
    detections = detect_anomalies(snapshot, [])
    result = assess(snapshot, detections)
    return {
        "severity": result["severity"],
        "codes": sorted(item["code"] for item in detections),
        "evidence_ids": result["evidence_ids"],
    }


def evaluate_language(rows, predictions=None):
    tallies = defaultdict(lambda: defaultdict(int))
    anomalies = defaultdict(int)
    failures = []
    for row in rows:
        task = row["task"]
        counts = tallies[task]
        counts["total"] += 1
        expected = json.loads(row["messages"][-1]["content"])
        result = analytical(row) if predictions is None else predictions.get(row["id"])
        if not isinstance(result, dict) or set(result) != set(expected):
            failures.append({"id": row["id"], "reason": "schema"})
            if task == "monitoring":
                anomalies["false_negatives"] += len(expected["codes"])
            continue
        if task == "monitoring":
            keys = ("severity", "codes", "evidence_ids")
            typed = result.get("severity") in ("none", "low", "medium", "high") and all(
                isinstance(result[key], list) and all(isinstance(item, str) for item in result[key])
                for key in keys[1:]
            )
            if not typed:
                failures.append({"id": row["id"], "reason": "schema"})
                anomalies["false_negatives"] += len(expected["codes"])
                continue
            facts = {item["id"] for item in json.loads(row["messages"][1]["content"])}
            proposed, gold = set(result["codes"]), set(expected["codes"])
            anomalies["true_positives"] += len(proposed & gold)
            anomalies["false_positives"] += len(proposed - gold)
            anomalies["false_negatives"] += len(gold - proposed)
            checks = {
                "severity": result["severity"] == expected["severity"],
                "findings": proposed == gold,
                "grounded": set(result["evidence_ids"]) <= facts
                and bool(result["evidence_ids"]) == bool(proposed),
                "evidence_exact": set(result["evidence_ids"]) == set(expected["evidence_ids"]),
                "as_expected": (not proposed and not gold) or bool(proposed and gold),
            }
        else:
            status, plan = result["status"], result["plan"]
            if status not in ("ok", "clarification", "unsupported", "insufficient_data") or (
                plan is not None and not isinstance(plan, dict)
            ):
                failures.append({"id": row["id"], "reason": "schema"})
                continue
            try:
                valid = (
                    validate_plan(plan, row["replay"]["context"]["snapshot"]) is not None
                    if plan
                    else status != "ok"
                )
            except ValueError:
                valid = False
            fields = (
                "intent",
                "entity_scope",
                "time_range",
                "tool",
                "filters",
                "metric",
                "unit",
                "aggregation",
            )
            checks = {
                "status": status == expected["status"],
                "plan_valid": valid,
                "plan_exact": plan == expected["plan"],
                **{field: (plan or {}).get(field) == (expected["plan"] or {}).get(field) for field in fields},
            }
            if predictions is None:
                replay = row["replay"]
                reference = replay["response"]
                actual = answer(replay["question"], replay["context"])
                checks.update(
                    {
                        "deterministic_rows_replay": actual["rows"] == reference["rows"],
                        "deterministic_grounding_replay": actual["evidence_ids"] == reference["evidence_ids"],
                    }
                )
        counts["schema"] += 1
        for key, passed in checks.items():
            counts[key] += int(passed)
        if not all(checks.values()):
            failures.append(
                {"id": row["id"], "reason": [key for key, passed in checks.items() if not passed]}
            )
    tp, fp, fn = (anomalies[key] for key in ("true_positives", "false_positives", "false_negatives"))
    anomalies["precision"] = tp / (tp + fp) if tp + fp else None
    anomalies["recall"] = tp / (tp + fn) if tp + fn else None
    anomalies["f1"] = 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else None
    return {
        "source": SOURCE,
        "method": "analytical" if predictions is None else "model_predictions",
        "counts": tallies,
        "static_anomaly_cards": anomalies,
        "failures": failures,
    }


def _benchmark_series(name, step):
    rng = Random(f"forecast-v1:{name}")
    inception = datetime(2026, 5, 31, 17, tzinfo=UTC)
    case = {"weekday": (1100, 1700), "cooling": (2200, 2500), "held_out_room": (110, 410)}[name]
    series = []
    for index in range(24 * 12 * 10):
        day, minute = divmod(index * 5, 1440)
        occupied = 450 <= minute < 1080 and day % 7 < 5
        phase = sin(tau * (minute / 1440 - 0.3))
        value = case[0] + case[1] * occupied * (1 + 0.12 * phase) + rng.uniform(-0.08, 0.08) * case[0]
        if name == "cooling" and occupied:
            value += day * 45
        series.append((inception + index * step, value))
    return series


def evaluate_detection_timeline():
    injections = {
        "voltage_deviation": {"voltage_v": 191.0},
        "stale_telemetry": {"quality": "STALE"},
        "invalid_environment": {"temperature_c": 99.0, "environment_quality": "INVALID"},
        "hvac_outside_schedule": {"loads": {"hvac": 680.0}},
    }
    timeline = {}
    for expected, change in injections.items():
        history, detection_ticks = [], []
        false_alarms = 0
        for tick in range(16):
            snapshot = fixture(minute=480 + tick * 5)
            injected = 8 <= tick < 12
            if injected:
                snapshot["readings"][3].update(change)
            events = detect_anomalies(snapshot, history)
            alerts = {event["code"] for event in events if event["scope_id"] == "f3-a"}
            if injected and expected in alerts:
                detection_ticks.append(tick)
            false_alarms += len(alerts - ({expected} if injected else set()))
            history.append(snapshot)
        timeline[expected] = {
            "injected_ticks": 4,
            "detected_ticks": len(detection_ticks),
            "false_alarms": false_alarms,
            "first_detection_delay_seconds_simulated": (detection_ticks[0] - 8) * 300
            if detection_ticks
            else None,
        }
    return timeline


def _fit_forest(series):
    from sklearn.ensemble import RandomForestRegressor

    def features(timestamp, last):
        phase = tau * (timestamp.hour * 60 + timestamp.minute) / 1440
        return [sin(phase), sin(phase + tau / 4), timestamp.weekday(), last]

    def fit(horizon):
        training = [
            (features(timestamp, series[index - horizon][1]), value)
            for index, (timestamp, value) in enumerate(series)
            if index >= horizon
        ]
        estimator = RandomForestRegressor(n_estimators=40, min_samples_leaf=4, random_state=42, n_jobs=1)
        estimator.fit([item[0] for item in training], [item[1] for item in training])
        return lambda moment, last: float(estimator.predict([features(moment, last)])[0])

    return {horizon: fit(horizon) for horizon in (1, 6, 12)}


def evaluate_forecasts(include_forest=False):
    step = timedelta(minutes=5)
    training_end, validation_end = 6 * 288, 8 * 288
    cases = {name: _benchmark_series(name, step) for name in ("weekday", "cooling", "held_out_room")}
    forest = _fit_forest(cases["weekday"][:training_end]) if include_forest else None
    report = {}
    for case, series in cases.items():
        report[case] = {}
        for horizon in (1, 6, 12):

            def score(start, end, series=series, horizon=horizon):
                errors = defaultdict(lambda: ([], []))
                for origin in range(start, end - horizon + 1, 12):
                    target, observed = series[origin + horizon - 1]
                    estimates = predictors(series[:origin], [target], step)
                    if forest:
                        estimates["random_forest"] = [forest[horizon](target, series[origin - 1][1])]
                    for method, values in estimates.items():
                        if values[0] is not None:
                            errors[method][0].append(observed)
                            errors[method][1].append(values[0])
                return {method: error_metrics(*pair) for method, pair in errors.items()}

            validation = score(training_end, validation_end)
            selected = min(validation, key=lambda method: validation[method]["mae_w"])
            report[case][horizon] = {
                "selected_on_validation": selected,
                "validation": validation,
                "test": score(validation_end, len(series)),
            }
    return {
        "source": SOURCE,
        "step_seconds": int(step.total_seconds()),
        "train_days": 6,
        "validation_days": 2,
        "test_days": 2,
        "forest": "evaluated" if forest else "optional scikit-learn candidate skipped",
        "results": report,
    }


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path)
    parser.add_argument("--predictions", type=Path)
    parser.add_argument("--split", choices=("validation", "test"), default="test")
    parser.add_argument("--suite", choices=("all", "language", "forecast"), default="all")
    parser.add_argument("--random-forest", action="store_true")
    args = parser.parse_args()
    onset = perf_counter()
    report = {}
    if args.suite in {"all", "language"}:
        rows = (
            load_dataset(args.dataset)[1][args.split] if args.dataset else list(examples(args.split, 42, 8))
        )
        predictions = None
        if args.predictions:
            predictions = {
                item["id"]: item["prediction"]
                for item in map(json.loads, args.predictions.read_text(encoding="utf-8").splitlines())
            }
            selected_tasks = {row["task"] for row in rows if row["id"] in predictions}
            if not selected_tasks or predictions.keys() - {row["id"] for row in rows}:
                parser.error("prediction IDs must belong to the configured evaluation split")
            rows = [row for row in rows if row["task"] in selected_tasks]
        report["language"] = evaluate_language(rows, predictions)
        if predictions is None:
            report["synthetic_detection_timeline"] = evaluate_detection_timeline()
    if args.suite in {"all", "forecast"}:
        report["forecast"] = evaluate_forecasts(args.random_forest)
    report["runtime_seconds"] = round(perf_counter() - onset, 4)
    print(json.dumps(report, indent=2))
