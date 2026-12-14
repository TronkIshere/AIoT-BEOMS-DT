import asyncio
import csv
import io
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from backend.runtime import Runtime
from backend.storage import Store
from simulation.building import BUILDING, DEVICES, FLOORS, SCHEDULES
from simulation.queries import catalog, daily_totals, scenario_list
from simulation.scenarios import SCENARIOS

DIST = Path(__file__).resolve().parents[1] / "experiment_page" / "dist"
LIMIT = Annotated[int, Query(ge=1, le=288)]
SCOPE = Annotated[str, Query(pattern=r"^[a-z0-9-]+$", max_length=64)]


class Control(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["play", "pause", "step", "reset", "speed", "scenario", "replay", "live"]
    speed: Literal[1, 10, 60, 360] | None = None
    seed: int | None = Field(default=None, ge=0, le=2_147_483_647)
    scenario: str | None = Field(default=None, max_length=40)
    run_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    question: str = Field(min_length=2, max_length=400)
    scope_id: str = Field(default="hec", pattern=r"^[a-z0-9-]+$", max_length=64)


def get_runtime(request: Request):
    return request.app.state.runtime


RT = Annotated[Runtime, Depends(get_runtime)]


def reading(snapshot, scope):
    row = next((item for item in snapshot["readings"] if item["id"] == scope), None)
    if row is None:
        raise HTTPException(404, "Unknown building location or meter")
    return row


def create_app(database=None, *, transports=True):
    @asynccontextmanager
    async def lifespan(service):
        store = Store(database or os.getenv("DATABASE_URL", ".local/hec.sqlite3"))
        runtime = None
        try:
            runtime = Runtime(store, transports=transports)
            service.state.runtime = runtime
            await runtime.start()
            yield
        finally:
            if runtime:
                await runtime.close()
            store.close()

    app = FastAPI(title="HEC Energy Workspace", version="0.1.0", lifespan=lifespan)

    @app.middleware("http")
    async def local_policy(request, call_next):
        hostname = request.url.hostname
        if hostname not in {"localhost", "127.0.0.1", "::1", "testserver"}:
            return JSONResponse({"detail": "Loopback host required."}, status_code=400)
        origin = request.headers.get("origin")
        if request.method == "POST" and origin and urlsplit(origin).hostname not in {"localhost", "127.0.0.1", "::1", "testserver"}:
            return JSONResponse({"detail": "Local origin required."}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health")
    def health(runtime: RT):
        return {"status": "ok", "mode": "SIMULATION", "mqtt": "mqtt" if runtime.delivery.client else "in-process",
                "database": "postgresql" if runtime.store.postgres else "sqlite",
                "modbus": "tcp" if runtime.bus else "in-process", "model_default": "deterministic"}

    @app.get("/api/ready")
    def ready(runtime: RT):
        if not runtime.delivery.connected or runtime.error:
            raise HTTPException(503, "The local simulation or broker is still unavailable")
        return health(runtime)

    app.get("/api/catalog")(catalog)

    @app.get("/api/building")
    def building():
        return BUILDING

    @app.get("/api/floors")
    def floors():
        return FLOORS

    @app.get("/api/rooms")
    def rooms():
        return [{**room, "floor_id": floor["id"]} for floor in FLOORS for room in floor["rooms"]]

    @app.get("/api/rooms/{room_id}")
    async def room(room_id: str, runtime: RT):
        row = reading(runtime.snapshot(), room_id)
        if row["kind"] != "room":
            raise HTTPException(404, "Unknown room")
        return row

    @app.get("/api/devices")
    async def devices(runtime: RT):
        return [{**device, **runtime.gateway.health.get(device["id"], {})} for device in DEVICES]

    @app.get("/api/devices/{device_id}")
    async def device(device_id: str, runtime: RT):
        details = next((device for device in DEVICES if device["id"] == device_id), None)
        if not details:
            raise HTTPException(404, "Unknown device")
        return {**details, **runtime.gateway.health.get(device_id, {})}

    @app.get("/api/telemetry")
    async def telemetry(runtime: RT, limit: Annotated[int, Query(ge=1, le=250)] = 15):
        snapshot = runtime.snapshot()
        return {"messages": runtime.store.latest_messages(snapshot["run_id"], limit), "duplicates": runtime.delivery.duplicates,
                "rejected": runtime.delivery.rejected, "dropped": runtime.delivery.dropped,
                "buffered": len(runtime.delivery.pending), "connected": runtime.delivery.connected}

    @app.get("/api/schedules")
    def schedules():
        return SCHEDULES

    @app.get("/api/simulation")
    async def simulation(runtime: RT):
        return runtime.snapshot()

    @app.get("/api/scenarios")
    def scenarios():
        return scenario_list()

    @app.get("/api/runs")
    async def runs(runtime: RT):
        return runtime.store.runs()

    @app.get("/api/events")
    async def events(request: Request, runtime: RT):
        async def stream():
            revision = -1
            while not await request.is_disconnected():
                if revision != runtime.revision:
                    revision = runtime.revision
                    yield f"data: {json.dumps(runtime.snapshot(), allow_nan=False)}\n\n"
                await asyncio.sleep(.35)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})

    @app.post("/api/simulation")
    async def control(command: Control, runtime: RT):
        async with runtime.lock:
            sim = runtime.simulation
            match command.action:
                case "play":
                    sim.running = True
                case "pause":
                    sim.running = False
                case "step":
                    sim.running = False
                    await runtime.step()
                case "speed":
                    if command.speed is None:
                        raise HTTPException(422, "A speed is required")
                    sim.speed = command.speed
                case "scenario" | "reset":
                    scenario = command.scenario or sim.scenario
                    if scenario not in SCENARIOS or (command.action == "scenario" and not command.scenario):
                        raise HTTPException(422, "Unknown or missing scenario")
                    await runtime.reset(command.seed if command.seed is not None else sim.seed, scenario)
                case "replay":
                    if not command.run_id or not runtime.replay(command.run_id):
                        raise HTTPException(404, "Run unavailable for replay")
                case "live":
                    sim.running = False
                    runtime.replay_frames = None
                    runtime.analysis_cache.clear()
            runtime.revision += 1
            return runtime.snapshot()

    @app.get("/api/energy/current")
    async def current(runtime: RT, scope: SCOPE = "hec"):
        return reading(runtime.snapshot(), scope)

    @app.get("/api/energy/history")
    async def history(runtime: RT, scope: SCOPE = "hec", limit: LIMIT = 144):
        reading(runtime.snapshot(), scope)
        return [{"timestamp": frame["timestamp"], "tick": frame["tick"], "reading": reading(frame, scope)}
                for frame in runtime.current_history()[-limit:]]

    @app.get("/api/energy/summary")
    async def energy_summary(runtime: RT, scope: SCOPE = "hec", limit: LIMIT = 288):
        points = await history(runtime, scope, limit)
        peak = max(points, key=lambda point: point["reading"]["active_power_w"])
        daily = daily_totals(runtime.snapshot(), runtime.current_history())[scope]
        return {"scope_id": scope, "samples": len(points), "peak_power_w": peak["reading"]["active_power_w"],
                "peak_at": peak["timestamp"], "today_kwh": daily, "interval_energy_kwh": sum(
                    point["reading"]["interval_energy_kwh"] for point in points), "source": "SIMULATED"}

    @app.get("/api/energy/daily")
    async def daily(runtime: RT):
        return daily_totals(runtime.snapshot(), runtime.current_history())

    @app.get("/api/environment")
    async def environment(runtime: RT, scope: SCOPE = "hec"):
        snapshot = runtime.snapshot()
        return {"time": snapshot["timestamp"], "outdoor": snapshot["weather"], "indoor": reading(snapshot, scope)}

    def analysis(runtime, name, scope, compute):
        snapshot = runtime.snapshot()
        reading(snapshot, scope)
        key = (snapshot["run_id"], snapshot["tick"], name, scope)
        if key not in runtime.analysis_cache:
            result = compute(snapshot, runtime.current_history())
            runtime.store.save_result(snapshot, name, scope, result)
            runtime.analysis_cache[key] = result
        return runtime.analysis_cache[key]

    @app.get("/api/forecast")
    async def forecast(runtime: RT, scope: SCOPE = "hec"):
        from ai import forecast as predict

        return analysis(runtime, "forecast", scope, lambda _, hist: predict(hist, scope_id=scope))

    @app.get("/api/anomalies")
    async def anomalies(runtime: RT):
        from ai import detect_anomalies

        return analysis(runtime, "anomalies", "hec", detect_anomalies)

    @app.get("/api/monitoring")
    async def monitoring(runtime: RT):
        from ai import assess

        alerts = await anomalies(runtime)
        return analysis(runtime, "monitoring", "hec", lambda frame, _: assess(frame, alerts))

    @app.get("/api/optimization")
    async def optimization(runtime: RT):
        from ai import recommend

        return analysis(runtime, "optimization", "hec", recommend)

    @app.post("/api/datamate")
    async def datamate(question: Question, runtime: RT):
        from ai import answer

        reading(runtime.snapshot(), question.scope_id)
        return answer(question.question, {"snapshot": runtime.snapshot(), "history": runtime.current_history(),
                                          "anomalies": await anomalies(runtime), "scope_id": question.scope_id})

    @app.get("/api/export")
    async def export(runtime: RT, scope: SCOPE = "hec", format: Literal["csv", "json"] = "csv"):
        values = await history(runtime, scope, 288)
        headers = {"Content-Disposition": f'attachment; filename="hec-{scope}.{format}"'}
        if format == "json":
            return JSONResponse(values, headers=headers)
        stream = io.StringIO()
        fields = ("active_power_w", "interval_energy_kwh", "cumulative_import_energy_kwh", "domain", "source", "quality")
        writer = csv.writer(stream)
        writer.writerow(["timestamp", "location_id", *fields])
        writer.writerows([entry["timestamp"], scope, *(entry["reading"][field] for field in fields)] for entry in values)
        return Response(stream.getvalue(), media_type="text/csv", headers=headers)

    if (DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

        @app.get("/", include_in_schema=False)
        def index():
            return FileResponse(DIST / "index.html")

    return app


app = create_app()
