from datetime import timedelta
from math import sqrt
from statistics import mean

from .common import BUILDING, MAX_HISTORY, MODE, SOURCE, cadence, evidence, good, instant, readings, stamp

METHODS = ("last_observed", "seasonal_naive", "same_time_mean", "linear_regression")
POWER = "active_power_w"
DAY = timedelta(days=1)


def predictors(observations, targets, step):
    indexed = dict(observations)
    last_time, last = observations[-1]
    recent = observations[-12:]
    line = None
    if len(recent) >= 8:
        x = [(time - last_time) / step for time, _ in recent]
        x_mean = mean(x)
        y_mean = mean(value for _, value in recent)
        slope = sum((i - x_mean) * (value - y_mean) for i, (_, value) in zip(x, recent))
        line = (slope / sum((i - x_mean) ** 2 for i in x), x_mean, y_mean)

    result = {method: [] for method in METHODS}
    for target in targets:
        matches = [indexed[target - days * DAY] for days in range(1, 8) if target - days * DAY in indexed]
        result["last_observed"].append(last)
        result["seasonal_naive"].append(indexed.get(target - DAY))
        result["same_time_mean"].append(mean(matches) if len(matches) >= 2 else None)
        if line is None:
            result["linear_regression"].append(None)
        else:
            slope, center, intercept = line
            result["linear_regression"].append(
                max(0.0, intercept + slope * ((target - last_time) / step - center))
            )
    return result


def error_metrics(actual, predicted):
    residuals = [abs(a - p) for a, p in zip(actual, predicted, strict=True)]
    if not residuals:
        return {"n": 0, "mae_w": None, "rmse_w": None, "wape_pct": None}
    denominator = sum(abs(x) for x in actual)
    return {
        "n": len(residuals),
        "mae_w": round(mean(residuals), 3),
        "rmse_w": round(sqrt(mean(x * x for x in residuals)), 3),
        "wape_pct": round(100 * sum(residuals) / denominator, 3) if denominator else None,
    }


def forecast(history, *, scope_id=BUILDING, horizon=12):
    if type(horizon) is not int or not 1 <= horizon <= 576:
        raise ValueError("horizon must be an integer from 1 to 576")
    output = {
        "status": "insufficient_data",
        "mode": MODE,
        "provenance": SOURCE,
        "scope_id": scope_id,
        "unit": "W",
        "points": [],
        "method": None,
        "metrics": {},
        "estimated_energy_kwh": None,
        "evidence_ids": [],
        "issued_at": None,
        "interval_seconds": None,
    }
    if not history:
        return output
    recent = history[-MAX_HISTORY:]
    scenario = recent[-1].get("scenario")
    run_id = recent[-1].get("run_id")
    same_scenario = []
    for snapshot in reversed(recent):
        if snapshot.get("scenario") != scenario or snapshot.get("run_id") != run_id:
            break
        same_scenario.append(snapshot)
    sequence = sorted(
        {
            parsed: snapshot
            for snapshot in reversed(same_scenario)
            if (parsed := instant(snapshot.get("timestamp")))
        }.items()
    )
    step = cadence([timestamp for timestamp, _ in sequence], recent[-1])
    if not step:
        return output
    observations, evidence_ids = [], []
    for timestamp, snapshot in sequence:
        measurement = readings(snapshot).get(scope_id, {})
        if good(measurement, POWER):
            observations.append((timestamp, measurement[POWER]))
            evidence_ids.append(evidence(snapshot, measurement, POWER)["id"])
    base_time = sequence[-1][0]
    if len(observations) < 4 or base_time - observations[-1][0] > 2 * step:
        return output

    targets = [base_time + i * step for i in range(1, horizon + 1)]
    future = predictors(observations, targets, step)
    eligible = [method for method in METHODS if all(x is not None for x in future[method])]
    if horizon > 12 and "linear_regression" in eligible:
        eligible.remove("linear_regression")
    scored = {method: ([], []) for method in eligible}
    # Matched historical origins keep missing seasons from making a baseline look artificially better.
    for index in range(max(8, len(observations) - 48), len(observations), max(1, horizon // 6)):
        test = observations[index : index + min(horizon, 12)]
        if not test or test[-1][0] - observations[index - 1][0] != len(test) * step:
            continue
        estimates = predictors(observations[:index], [time for time, _ in test], step)
        if any(None in estimates[method] for method in eligible):
            continue
        for method in eligible:
            scored[method][0].extend(value for _, value in test)
            scored[method][1].extend(estimates[method])

    metrics = {method: error_metrics(*scored[method]) for method in eligible}
    validated = [method for method in eligible if metrics[method]["n"] >= 8]
    method = (
        min(validated, key=lambda candidate: metrics[candidate]["mae_w"]) if validated else "last_observed"
    )
    error = metrics[method]["mae_w"] if validated else None
    points = [
        {
            "timestamp": stamp(time),
            "active_power_w": round(value, 2),
            "lower_w": round(max(0, value - error), 2) if error is not None else None,
            "upper_w": round(value + error, 2) if error is not None else None,
        }
        for time, value in zip(targets, future[method], strict=True)
    ]
    return {
        **output,
        "status": "ok",
        "method": method,
        "metrics": metrics,
        "points": points,
        "estimated_energy_kwh": round(sum(future[method]) * step.total_seconds() / 3_600_000, 6),
        "evidence_ids": evidence_ids[-12:],
        "issued_at": stamp(base_time),
        "interval_seconds": step.total_seconds(),
    }
