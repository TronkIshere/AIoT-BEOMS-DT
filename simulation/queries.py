from datetime import datetime

from simulation.building import BUILDING, DEVICES, FLOORS, SCHEDULES, TOPOLOGY
from simulation.engine import LOCAL
from simulation.scenarios import SCENARIOS


def scenario_list():
    return [{"id": key, "label": label, "description": description} for key, (label, description) in SCENARIOS.items()]


def catalog():
    return {"building": BUILDING, "floors": FLOORS, "devices": DEVICES, "schedules": SCHEDULES,
            "topology": TOPOLOGY, "scenarios": scenario_list()}


def daily_totals(snapshot, frames):
    time = datetime.fromisoformat(snapshot["timestamp"]).astimezone(LOCAL)
    midnight = time.replace(hour=0, minute=0, second=0, microsecond=0)
    totals = {item["id"]: 0.0 for item in snapshot["readings"]}
    for frame in frames:
        if midnight < datetime.fromisoformat(frame["timestamp"]) <= time:
            for item in frame["readings"]:
                totals[item["id"]] += item["interval_energy_kwh"]
    return totals
