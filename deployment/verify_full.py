"""Smoke-test a running loopback Compose stack against the real transport services."""

import argparse
import json
import subprocess
from time import monotonic, sleep
from urllib.request import Request, urlopen


def verify(base, reconnect=False):
    def request(path, data=None):
        body = json.dumps(data).encode() if data is not None else None
        with urlopen(Request(f"{base}/api/{path}", data=body, headers={"Content-Type": "application/json"}),
                     timeout=8) as response:
            return json.load(response)

    def telemetry_until(predicate):
        deadline = monotonic() + 12
        while monotonic() < deadline:
            state = request("telemetry?limit=250")
            if predicate(state):
                return state
            sleep(.25)
        raise AssertionError("Expected MQTT traffic did not reach the database")

    mode = request("ready")
    assert (mode["database"], mode["modbus"], mode["mqtt"]) == ("postgresql", "tcp", "mqtt"), mode
    original = request("simulation")
    try:
        duplicate_start = request("telemetry")["duplicates"]
        request("simulation", {"action": "scenario", "scenario": "duplicate", "seed": 42})
        expected = "hec/energy/f2/meter-f2"
        telemetry = telemetry_until(lambda state: state["duplicates"] > duplicate_start
                                     and any(row["topic"] == expected for row in state["messages"]))
        received = [message for message in telemetry["messages"] if message["topic"] == expected]
        assert len(received) == 1 and "received_at" in received[0]
        assert received[0]["values"]["active_power_w"] > 0
        request("simulation", {"action": "scenario", "scenario": "meter-offline"})
        assert not request("devices/meter-f2")["online"]
        assert any(alert["scope_id"] == "meter-f2" for alert in request("anomalies"))
        request("simulation", {"action": "scenario", "scenario": "normal", "seed": original["seed"]})
        assert request("devices/meter-f2")["online"]
        assert request("forecast")["status"] == "ok"
        result = request("datamate", {"question": "How much electricity did the building consume today?"})
        assert result["status"] == "ok" and result["evidence_ids"]
        if reconnect:
            try:
                subprocess.run(["docker", "compose", "stop", "mqtt"], check=True)
                telemetry_until(lambda state: not state["connected"])
                offline = request("simulation", {"action": "step"})
                telemetry_until(lambda state: state["buffered"] > 0)
            finally:
                subprocess.run(["docker", "compose", "start", "mqtt"], check=True)
            identity = "{}:{}:energy:meter-f2".format(offline["run_id"], offline["tick"])
            telemetry_until(lambda state: state["connected"] and not state["buffered"]
                            and any(row["id"] == identity for row in state["messages"]))
            print("PASS: broker stop, message buffering, reconnect, and persisted replay")
        print("PASS: PostgreSQL persistence, Modbus TCP, MQTT deduplication, meter recovery, offline numerical AI")
    finally:
        request("simulation", {"action": "scenario", "scenario": original["scenario"], "seed": original["seed"]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000",
                        choices=[f"http://127.0.0.1:{port}" for port in (8000, 8001)])
    parser.add_argument("--verify-reconnect", action="store_true",
                        help="Temporarily stop and restart the MQTT service from this Compose project.")
    args = parser.parse_args()
    verify(args.base_url, args.verify_reconnect)
