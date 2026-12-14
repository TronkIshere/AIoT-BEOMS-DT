import csv
import io

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app, daily_totals


@pytest.fixture
def client():
    with TestClient(create_app(":memory:", transports=False)) as test_client:
        yield test_client


def command(client, **values):
    response = client.post("/api/simulation", json=values)
    assert response.status_code == 200, response.text
    return response.json()


def test_catalog_history_and_export(client):
    assert client.get("/api/ready").json()["mode"] == "SIMULATION"
    catalog = client.get("/api/catalog").json()
    assert len(catalog["scenarios"]) == 25
    assert len(catalog["floors"]) == 9
    assert client.get("/api/rooms/f2-class-a").json()["source"] == "SIMULATED"
    assert client.get("/api/energy/history", params={"scope": "absent"}).status_code == 404
    assert client.get("/api/energy/history", params={"limit": -2}).status_code == 422
    summary = client.get("/api/energy/summary").json()
    assert summary["today_kwh"] == pytest.approx(client.get("/api/energy/daily").json()["hec"])
    csv_text = client.get("/api/export?scope=f2").text
    rows = list(csv.DictReader(io.StringIO(csv_text)))
    assert all(row["location_id"] == "f2" and row["source"] == "SIMULATED" for row in rows)
    assert len(rows) == summary["samples"]


def test_daily_rollup_excludes_the_prior_days_midnight_interval():
    def frame(timestamp, energy):
        return {"timestamp": timestamp, "readings": [{"id": "hec", "interval_energy_kwh": energy}]}

    before = frame("2026-06-01T16:55:00+00:00", 3.0)
    midnight = frame("2026-06-01T17:00:00+00:00", 2.0)
    current = frame("2026-06-01T17:05:00+00:00", 1.0)
    assert daily_totals(midnight, [before, midnight])["hec"] == 0
    assert daily_totals(current, [before, midnight, current])["hec"] == 1


def test_replay_scenario_and_control_validation(client):
    state = client.get("/api/simulation").json()
    after = command(client, action="step")
    assert after["tick"] == state["tick"] + 1
    command(client, action="speed", speed=60)
    assert client.get("/api/simulation").json()["status"]["speed"] == 60
    failure = client.post("/api/simulation", json={"action": "play"}, headers={"origin": "https://other.invalid"})
    assert failure.status_code == 403
    assert client.post("/api/simulation", json={"action": "write-register"}).status_code == 422
    offline = command(client, action="scenario", scenario="meter-offline", seed=42)
    assert offline["run_id"] != state["run_id"]
    assert not client.get("/api/devices/meter-f2").json()["online"]
    assert any(alert["scope_id"] == "meter-f2" for alert in client.get("/api/anomalies").json())
    replay = command(client, action="replay", run_id=state["run_id"])
    assert replay["status"]["replay"] and replay["tick"] == 0
    assert command(client, action="step")["tick"] == 1
    assert command(client, action="live")["run_id"] == offline["run_id"]
    command(client, action="scenario", scenario="normal")
    assert client.get("/api/devices/meter-f2").json()["online"]


def test_ai_offline_answers_and_comparison(client):
    assert client.get("/api/forecast").json()["status"] == "ok"
    result = client.post("/api/datamate", json={"question": "How much electricity did the building consume today?"}).json()
    assert result["status"] == "ok" and result["evidence_ids"]
    assert result["time_range"] and result["provenance"] == "SIMULATED"
    assert client.post("/api/datamate", json={"question": "Write a poem about dragons"}).json()["status"] == "unsupported"
    command(client, action="scenario", scenario="lights-after-hours")
    assert client.get("/api/monitoring").json()["needs_human_review"]
    comparison = client.get("/api/optimization").json()["comparison"]
    assert comparison["baseline_kwh"] > comparison["optimized_kwh"] > 0
    assert comparison["baseline_kwh"] == pytest.approx(comparison["optimized_kwh"] + comparison["estimated_savings_kwh"], rel=1e-6)
