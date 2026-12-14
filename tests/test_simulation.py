from math import sqrt

import pytest

from simulation.engine import Simulation, ac_electrical, dc_electrical, interval_kwh
from simulation.scenarios import SCENARIOS


def scope(frame, key):
    return next(row for row in frame["readings"] if row["id"] == key)


def test_electrical_units_and_domain():
    single = ac_electrical(1840, 230, .8)
    assert single["current_a"] == pytest.approx(10)
    assert single["apparent_power_va"] == pytest.approx(2300)
    assert single["reactive_power_var"] == pytest.approx(1380)
    three = ac_electrical(5520, 230, .8, phases=3)
    assert three["current_a"] == pytest.approx(5520 / (sqrt(3) * sqrt(3) * 230 * .8))
    assert dc_electrical(12, 2)["active_power_w"] == 24
    assert dc_electrical(12, 2)["power_factor"] is None
    assert interval_kwh(6000, 300) == .5


def test_determinism_and_aggregates():
    first, second = Simulation(warmup=False), Simulation(warmup=False)
    for _ in range(20):
        frame = first.advance()
        other = second.advance()
        assert frame["readings"] == other["readings"]
        assert frame["timestamp"] == other["timestamp"]
        building = scope(frame, "hec")
        floors = [row for row in frame["readings"] if row["kind"] == "floor"]
        rooms = [row for row in frame["readings"] if row["kind"] == "room"]
        assert len(floors) == 9 and len(rooms) == 36
        for field in ("active_power_w", "reactive_power_var", "interval_energy_kwh", "cumulative_import_energy_kwh"):
            assert building[field] == pytest.approx(sum(row[field] for row in floors))
            assert building[field] == pytest.approx(sum(row[field] for row in rooms))
        assert scope(frame, "dc-lab")["domain"] == "DC"
        assert scope(frame, "dc-lab")["interval_energy_kwh"] > 0
    assert first.initial[0]["readings"][0]["interval_energy_kwh"] == 0
    assert first.current["readings"][0]["cumulative_import_energy_kwh"] > 0


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_all_scenarios_publish_a_finite_frame(scenario):
    from backend.storage import json_text

    frame = Simulation(seed=21, scenario=scenario, warmup=False).advance()
    assert frame["scenario"] == scenario
    assert frame["data_source"] == "SIMULATED"
    assert len(frame["readings"]) == 59
    assert json_text(frame)


def test_scenario_responses_and_quality_are_distinct():
    baseline = Simulation().current
    assert scope(baseline, "hec")["active_power_w"] < baseline["demand_limit_w"]
    overflow = Simulation(scenario="demand-limit").current
    assert scope(overflow, "hec")["active_power_w"] > overflow["demand_limit_w"]
    assert scope(Simulation(scenario="spike").current, "f2-class-a")["active_power_w"] > 8000
    assert scope(Simulation(scenario="weekend").current, "hec")["active_power_w"] < scope(baseline, "hec")["active_power_w"]
    assert scope(Simulation(scenario="low-pf").current, "hec")["power_factor"] == pytest.approx(.72)
    assert not scope(Simulation(scenario="meter-offline").current, "meter-f2")["online"]
    assert scope(Simulation(scenario="environment-offline").current, "f2-class-a")["temperature_c"] is None
    invalid = scope(Simulation(scenario="invalid-sensor").current, "f2-class-a")
    assert invalid["quality"] == "GOOD" and invalid["environment_quality"] == "INVALID"
    empty = scope(Simulation(scenario="empty-scheduled").current, "f2-class-a")
    assert empty["estimated_occupancy"] == 0 and empty["scheduled_occupancy"] > 0
