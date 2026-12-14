"""Browser-session entry point for the shared Python simulator on GitHub Pages."""

import csv
import io
import json
from collections import deque
from datetime import UTC, datetime
from time import monotonic

from ai import answer, assess, detect_anomalies, forecast, recommend
from simulation.building import DEVICES
from simulation.engine import INTERVAL_SECONDS, SPEEDS, Simulation
from simulation.queries import catalog, daily_totals
from simulation.scenarios import SCENARIOS


class Demo:
    def __init__(self):
        self.runs = deque(maxlen=5)
        self.revision = 0
        self.reset(42, "normal")

    def reset(self, seed, scenario):
        self.engine = Simulation(seed, scenario)
        self.history = deque(self.engine.initial, maxlen=864)
        self.runs.appendleft(({"id": self.engine.run_id, "scenario": scenario, "seed": seed,
                               "started_at": datetime.now(UTC).isoformat()}, self.history))
        self.replay = None
        self.replay_index = 0
        self.last_tick = monotonic()

    @property
    def frames(self):
        return self.replay[:self.replay_index + 1] if self.replay is not None else list(self.history)

    def snapshot(self):
        frame = self.replay[self.replay_index] if self.replay is not None else self.engine.current
        return {**frame, "revision": self.revision, "error": None,
                "status": {"running": self.engine.running, "speed": self.engine.speed, "replay": self.replay is not None}}

    def step(self):
        if self.replay is None:
            self.history.append(self.engine.advance())
        elif self.replay_index + 1 < len(self.replay):
            self.replay_index += 1
        else:
            self.engine.running = False
        self.revision += 1

    def clock(self):
        now = monotonic()
        if self.engine.running and now - self.last_tick >= INTERVAL_SECONDS / self.engine.speed:
            self.last_tick = now
            self.step()
            return self.snapshot()
        return None

    def control(self, data):
        action = data.get("action")
        match action:
            case "play" | "pause":
                self.engine.running = action == "play"
            case "step":
                self.engine.running = False
                self.step()
            case "reset" | "scenario":
                seed = data.get("seed", self.engine.seed)
                scenario = data.get("scenario", self.engine.scenario)
                if type(seed) is not int or not 0 <= seed <= 2_147_483_647 or scenario not in SCENARIOS:
                    raise ValueError("Invalid scenario or seed")
                self.reset(seed, scenario)
            case "speed":
                speed = data.get("speed")
                if speed not in SPEEDS:
                    raise ValueError("Invalid simulation speed")
                self.engine.speed = speed
            case "replay":
                saved = next((frames for meta, frames in self.runs if meta["id"] == data.get("run_id")), None)
                if saved is None:
                    raise ValueError("Run unavailable for replay")
                self.replay, self.replay_index = list(saved), 0
                self.engine.running = False
            case "live":
                self.replay = None
                self.engine.running = False
            case _:
                raise ValueError("Unknown simulation action")
        self.last_tick = monotonic()
        self.revision += 1
        return self.snapshot()

    def handle(self, path, params, data):
        if path == "catalog":
            return catalog()
        if path == "simulation":
            return self.snapshot() if data is None else self.control(data)
        if path == "runs":
            return [meta for meta, _ in self.runs]
        if path == "health":
            return {"database": "Browser session", "mqtt": "Compose only", "modbus": "Simulated profiles"}
        if path == "telemetry":
            return {"connected": False, "buffered": 0, "duplicates": 0, "dropped": 0, "rejected": 0, "messages": []}

        snapshot = self.snapshot()
        readings = {row["id"]: row for row in snapshot["readings"]}
        if path == "devices" or path.startswith("devices/"):
            def device_state(device):
                row = readings.get(device["id"], {})
                if "unit" not in device:
                    return device
                return {**device, "online": row["online"], "quality": row["quality"]}

            if path == "devices":
                return [device_state(device) for device in DEVICES]
            return device_state(next(device for device in DEVICES if device["id"] == path.removeprefix("devices/")))
        frames = self.frames
        scope = (data or {}).get("scope_id", params.get("scope", "hec"))
        if scope not in readings:
            raise ValueError("Unknown location or meter")
        match path:
            case "energy/daily":
                return daily_totals(snapshot, frames)
            case "energy/history" | "export":
                limit = min(288, max(1, int(params.get("limit", 288))))
                points = [{"timestamp": frame["timestamp"], "tick": frame["tick"], "reading": next(
                    row for row in frame["readings"] if row["id"] == scope
                )} for frame in frames[-limit:]]
                if path == "energy/history":
                    return points
                if params.get("format") == "json":
                    return json.dumps(points, ensure_ascii=False)
                output = io.StringIO()
                fields = ("active_power_w", "interval_energy_kwh", "cumulative_import_energy_kwh",
                          "domain", "source", "quality")
                writer = csv.writer(output)
                writer.writerow(["timestamp", "location_id", *fields])
                writer.writerows([point["timestamp"], scope, *(point["reading"][field] for field in fields)]
                                 for point in points)
                return output.getvalue()
            case "forecast":
                return forecast(frames, scope_id=scope)
            case "anomalies":
                return detect_anomalies(snapshot, frames)
            case "monitoring":
                return assess(snapshot, detect_anomalies(snapshot, frames))
            case "optimization":
                return recommend(snapshot, frames)
            case "datamate":
                return answer(data["question"], {"snapshot": snapshot, "history": frames, "scope_id": scope,
                                                 "anomalies": detect_anomalies(snapshot, frames)})
            case _:
                raise ValueError("Endpoint unavailable in this browser demo")


demo = Demo()


def request(path, params, data):
    try:
        result = demo.handle(path, json.loads(params), json.loads(data))
        return json.dumps({"data": result}, ensure_ascii=False, allow_nan=False)
    except (KeyError, StopIteration, TypeError, ValueError) as error:
        return json.dumps({"error": str(error) or "Resource unavailable"}, ensure_ascii=False)


def tick():
    return json.dumps(demo.clock(), ensure_ascii=False, allow_nan=False)
