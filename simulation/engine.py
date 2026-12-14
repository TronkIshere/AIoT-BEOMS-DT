from datetime import UTC, datetime, timedelta, timezone
from math import cos, hypot, pi, sin, sqrt
from random import Random
from uuid import uuid4

from simulation.building import DEVICES, FLOORS
from simulation.scenarios import AFTER_HOURS, SCENARIOS

EPOCH = datetime(2026, 5, 31, 17, tzinfo=UTC)
LOCAL = timezone(timedelta(hours=7))
INTERVAL_SECONDS = 300
DEMAND_LIMIT_W = 60_000
SPEEDS = (1, 10, 60, 360)
CAPACITY = {"classroom": 36, "lab": 25, "office": 16, "hall": 80, "lobby": 22, "library": 36,
            "parking": 6, "electrical": 0, "services": 7, "corridor": 4}
CONDITIONED = {"classroom", "lab", "office", "hall", "lobby", "library"}
ESSENTIAL = {"parking", "electrical", "services", "corridor"}


def interval_kwh(power_w, seconds):
    return power_w * seconds / 3_600_000


def ac_electrical(power_w, voltage_v, power_factor, phases=1, weights=(1 / 3, 1 / 3, 1 / 3)):
    apparent = power_w / power_factor
    currents = [apparent * weight / voltage_v for weight in weights] if phases == 3 else [apparent / voltage_v]
    return {"active_power_w": power_w, "apparent_power_va": apparent,
            "reactive_power_var": sqrt(max(0, apparent**2 - power_w**2)), "voltage_v": voltage_v,
            "current_a": sum(currents) / len(currents), "phase_current_a": currents,
            "power_factor": power_factor if apparent else 1.0, "frequency_hz": 50.0}


def dc_electrical(voltage_v, current_a):
    power = voltage_v * current_a
    return {"active_power_w": power, "voltage_v": voltage_v, "current_a": current_a,
            "reactive_power_var": None, "frequency_hz": None, "power_factor": None,
            "apparent_power_va": None, "phase_current_a": []}


def environment(hour, scenario):
    return {
        "outdoor_temperature_c": round(29 + 4 * cos((hour - 15) * pi / 12) + (5 if scenario == "hot-weather" else 0), 2),
        "outdoor_humidity_pct": round(68 - 13 * cos((hour - 15) * pi / 12), 2),
        "outdoor_illuminance_lux": round(30_000 * max(0, sin((hour - 6) * pi / 12))),
    }


def room_state(room, hour, rng, scenario, weather, tick, activated, stamp):
    kind = room["kind"]
    target = room["id"] == "f2-class-a"
    start, end = (7, 20) if scenario == "exam" else (7.5, 18)
    scheduled = start <= hour < end
    if scenario == "holiday":
        scheduled = False
    elif scenario == "weekend":
        scheduled = kind in {"lobby", "office", "library"} and 9 <= hour < 13
    capacity = CAPACITY[kind]
    expected = round(capacity * (0.68 if scheduled else 0))
    occupancy = round(capacity * rng.uniform(0.45, 0.9)) if scheduled else 0
    if scheduled and kind in {"classroom", "hall"} and scenario == "high-occupancy":
        occupancy = capacity
    if target and scenario == "empty-scheduled":
        occupancy = 0
    if target and scenario == "unexpected-usage" and not scheduled:
        occupancy = 17
    daytime = weather["outdoor_illuminance_lux"] / 30_000
    lights = scheduled or occupancy > 0 or kind in {"parking", "corridor"}
    cooling = (scheduled or occupancy > 0) and kind in CONDITIONED
    if kind in {"classroom", "lab"}:
        lights = lights or scenario == "lights-after-hours"
        cooling = cooling or scenario == "cooling-after-hours"
    outdoor = weather["outdoor_temperature_c"]
    cooling_factor = 1.5 if scenario in {"cooling-demand", "demand-limit"} else 1.0
    loads = {
        "lighting": (110 + capacity * 4.6) * (1 - daytime * .48) if lights else 0,
        "hvac": (270 + capacity * 16 + max(0, outdoor - 26) * 95) * cooling_factor if cooling else 0,
        "plugs": (occupancy * (31 if kind == "lab" else 12) + 54) if occupancy or scheduled else 0,
        "ventilation": 330 if kind == "parking" else 95 if lights and kind in ESSENTIAL else 0,
        "elevator": 350 + 300 * (tick % 6 == 0) if kind == "lobby" and scheduled else 0,
        "server": 950 if kind == "electrical" else 0,
        "standby": 75 * (5 if scenario == "standby" else 1),
    }
    if scenario in {"high-baseline", "demand-limit"}:
        loads["plugs"] += 380 if scenario == "high-baseline" else 1300
    if target and scenario == "spike" and (tick - activated) % 24 == 0:
        loads["plugs"] += 8000
    natural_lux = round(300 * daytime * rng.uniform(.75, 1.2))
    artificial_lux = 325 if lights else 0
    temperature = round((24 + (outdoor - 24) * (.16 if cooling else .66)) + occupancy * .022, 2)
    env_quality = "GOOD"
    if target and scenario == "environment-offline":
        env_quality = "MISSING"
    if target and scenario == "frozen-sensor":
        temperature, env_quality = 25.0, "STALE"
    if target and scenario == "invalid-sensor":
        temperature, env_quality = 99.0, "INVALID"
    motion = occupancy > 0 and rng.random() < .8
    return {
        "loads": {key: round(value, 3) for key, value in loads.items()},
        "temperature_c": None if env_quality == "MISSING" else temperature,
        "humidity_pct": None if env_quality == "MISSING" else round(weather["outdoor_humidity_pct"] - (7 if cooling else 0), 2),
        "illuminance_lux": None if env_quality == "MISSING" else natural_lux + artificial_lux,
        "natural_illuminance_lux": natural_lux, "artificial_illuminance_lux": artificial_lux,
        "environment_quality": env_quality, "motion_detected": None if env_quality == "MISSING" else motion,
        "last_motion_at": stamp if motion and env_quality != "MISSING" else None,
        "estimated_occupancy": occupancy, "scheduled_occupancy": expected,
        "occupancy_confidence": .85, "occupancy_source": "synthetic_schedule_model",
    }


class Simulation:
    def __init__(self, seed=42, scenario="normal", warmup=True):
        if scenario not in SCENARIOS:
            raise ValueError("Unknown scenario")
        self.seed, self.scenario = seed, scenario
        self.tick = 0
        self.activated = 0 if scenario not in AFTER_HOURS else 216
        self.running, self.speed = False, 360
        self.run_id = uuid4().hex
        self.energy, self.last_motion, self.monthly_energy = {}, {}, {}
        self.replay = False
        target = (216 if scenario in AFTER_HOURS else 96) if warmup else 0
        self.initial = [self._frame(index) for index in range(target + 1)]
        self.tick = target
        self.current = self.initial[-1]

    def advance(self):
        self.tick += 1
        self.current = self._frame(self.tick)
        return self.current

    def _frame(self, tick):
        time = EPOCH + timedelta(seconds=tick * INTERVAL_SECONDS)
        local = time.astimezone(LOCAL)
        hour = local.hour + local.minute / 60
        stamp = time.isoformat()
        rng = Random(f"{self.seed}:{tick}")
        weather = environment(hour, self.scenario)
        accounting_time = local - timedelta(microseconds=1)
        month = (local.year, local.month)
        if month != (accounting_time.year, accounting_time.month):
            self.monthly_energy.clear()
        voltage = 197 if self.scenario == "voltage-deviation" else 230 + rng.uniform(-2.3, 2.3)
        pf = .72 if self.scenario == "low-pf" else .95
        weights = (.48, .31, .21) if self.scenario == "phase-imbalance" else (.34, .333, .327)
        readings = []

        def record(entity, kind, parent, electrical, domain="AC", extras=None):
            key = entity["id"]
            energy = interval_kwh(electrical["active_power_w"], INTERVAL_SECONDS) if tick else 0
            self.energy[key] = self.energy.get(key, 0) + energy
            if month == (accounting_time.year, accounting_time.month):
                self.monthly_energy[key] = self.monthly_energy.get(key, 0) + energy
            return {"id": key, "label": entity["label"], "kind": kind, "parent_id": parent, **electrical,
                    "domain": domain, "source": "SIMULATED", "quality": "GOOD",
                    "interval_energy_kwh": energy, "cumulative_import_energy_kwh": self.energy[key],
                    "monthly_import_energy_kwh": self.monthly_energy.get(key, 0.0),
                    "temperature_c": None, "humidity_pct": None, "illuminance_lux": None,
                    "estimated_occupancy": None, "scheduled_occupancy": None,
                    **(extras or {})}

        rooms, floors = [], []
        for floor in FLOORS:
            floor_rows = []
            for room in floor["rooms"]:
                state = room_state(room, hour, rng, self.scenario, weather, tick, self.activated, stamp)
                if state["last_motion_at"]:
                    self.last_motion[room["id"]] = stamp
                state["last_motion_at"] = self.last_motion.get(room["id"])
                state["room_kind"] = room["kind"]
                floor_rows.append(record(room, "room", floor["id"],
                                         ac_electrical(sum(state["loads"].values()), voltage, pf), extras=state))
            rooms.extend(floor_rows)
            floors.append(record(floor, "floor", "hec", self._aggregate(floor_rows, voltage, weights),
                                 extras=self._environment_summary(floor_rows)))
        main = record({"id": "hec", "label": "HEC Building"}, "building", None,
                      self._aggregate(floors, voltage, weights), extras=self._environment_summary(rooms))
        readings.extend([main, *floors, *rooms])
        lookup = {item["id"]: item for item in readings}
        for device in DEVICES:
            if device["profile"] == "gateway":
                continue
            if device["id"] == "dc-lab":
                lab_loads = {"led": 9.6, "fan": 16.8 if weather["outdoor_temperature_c"] > 27 else 0}
                readings.append(record(device, "lab", None, dc_electrical(12, sum(lab_loads.values()) / 12),
                                       domain="DC", extras={"loads": lab_loads}))
                continue
            base = main if device["id"] in {"substation", "mdb"} else lookup[device["location_id"]]
            special = device["id"] == "meter-f2"
            quality = {"meter-offline": "STALE", "missing": "MISSING", "delayed": "STALE"}.get(self.scenario, "GOOD") if special else "GOOD"
            readings.append({**base, "id": device["id"], "label": device["label"], "kind": "device",
                             "parent_id": device["location_id"], "quality": quality, "profile": device["profile"],
                             "online": not (special and self.scenario == "meter-offline")})
        return {"run_id": self.run_id, "tick": tick, "timestamp": stamp, "interval_seconds": INTERVAL_SECONDS,
                "scenario": self.scenario, "seed": self.seed, "readings": readings, "weather": weather,
                "demand_limit_w": DEMAND_LIMIT_W, "data_source": "SIMULATED",
                "status": {"running": self.running, "speed": self.speed, "replay": self.replay}}

    @staticmethod
    def _aggregate(rows, voltage, weights):
        power = sum(row["active_power_w"] for row in rows)
        reactive = sum(row["reactive_power_var"] for row in rows)
        apparent = hypot(power, reactive)
        return ac_electrical(power, voltage, power / apparent if apparent else 1, 3, weights)

    @staticmethod
    def _environment_summary(rows):
        usable = [row for row in rows if row.get("environment_quality") == "GOOD"]
        env = {field: round(sum(row[field] for row in usable) / len(usable), 2) if usable else None
               for field in ("temperature_c", "humidity_pct", "illuminance_lux")}
        return {**env, "estimated_occupancy": sum(row["estimated_occupancy"] for row in rows),
                "scheduled_occupancy": sum(row["scheduled_occupancy"] for row in rows)}
