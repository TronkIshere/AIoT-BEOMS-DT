from datetime import UTC, datetime, timedelta, timezone
from itertools import pairwise
from math import isfinite
from statistics import median
from unicodedata import category, normalize

LOCAL = timezone(timedelta(hours=7))
MODE = "analytical"
SOURCE = "SIMULATED"
BUILDING = "hec"
MAX_HISTORY = 15_000
ENVIRONMENT_METRICS = {"temperature_c", "humidity_pct", "illuminance_lux", "estimated_occupancy"}


def instant(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
        return parsed.astimezone(UTC) if parsed.utcoffset() is not None else None
    except ValueError:
        return None


def stamp(value):
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def number(value):
    return type(value) in {int, float} and isfinite(value)


def good(reading, metric):
    quality = (
        reading.get("environment_quality", reading.get("quality"))
        if metric in ENVIRONMENT_METRICS
        else reading.get("quality")
    )
    return quality == "GOOD" and number(reading.get(metric))


def readings(snapshot):
    return {row["id"]: row for row in snapshot.get("readings", [])}


def cadence(times, snapshot=None):
    configured = (snapshot or {}).get("interval_seconds")
    if number(configured) and 1 <= configured <= 3600:
        return timedelta(seconds=configured)
    gaps = [(later - earlier).total_seconds() for earlier, later in pairwise(times) if later > earlier]
    return timedelta(seconds=median(gaps[-24:])) if gaps else None


def evidence(snapshot, reading, field):
    return {
        "id": f"reading:{snapshot['timestamp']}:{reading['id']}:{field}",
        "scope_id": reading["id"],
        "timestamp": snapshot["timestamp"],
        "field": field,
        "value": reading.get(field),
        "quality": reading.get("environment_quality", reading.get("quality"))
        if field in ENVIRONMENT_METRICS
        else reading.get("quality"),
        "source": SOURCE,
    }


def normalized(text):
    plain = normalize("NFD", text.casefold()).replace("đ", "d")
    return "".join(char for char in plain if category(char) != "Mn")


def current_history(snapshot, history):
    by_time = {}
    end = instant(snapshot.get("timestamp"))
    if end is None:
        return []
    for item in [*history[-MAX_HISTORY:], snapshot]:
        timestamp = instant(item.get("timestamp"))
        if timestamp is not None and timestamp <= end and item.get("run_id") == snapshot.get("run_id"):
            by_time[timestamp] = item
    return [item for _, item in sorted(by_time.items())]
