from collections import deque
from datetime import UTC, datetime
from threading import RLock
from typing import Literal

import paho.mqtt.client as mqtt
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, ValidationError
from pymodbus.exceptions import ModbusException

from gateway.modbus import METERS, REGISTER_MAPS, MeterError, decode_float, memory_read


class Message(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-f0-9]{32}:[0-9]+:(energy|environment|status|alerts):[a-z0-9-]+$")
    run_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    timestamp: datetime
    device_id: str = Field(pattern=r"^[a-z0-9-]+$", max_length=64)
    location_id: str = Field(pattern=r"^[a-z0-9-]+$", max_length=64)
    source: Literal["SIMULATED"]
    quality: Literal["GOOD", "SUSPECT", "INVALID", "MISSING", "STALE"]
    category: Literal["energy", "environment", "status", "alerts"]
    values: dict[str, FiniteFloat | bool | str | None]

    @property
    def topic(self):
        if self.category in {"energy", "environment"}:
            return f"hec/{self.category}/{self.location_id}/{self.device_id}"
        return f"hec/device/{self.device_id}/status" if self.category == "status" else "hec/system/alerts"


class Delivery:
    def __init__(self, store, host=None, port=1883, qos=1):
        self.store, self.host, self.port, self.qos = store, host, port, qos
        self.connected = not host
        self.pending = deque()
        self.lock = RLock()
        self.duplicates = self.rejected = self.dropped = 0
        self.client = None
        if host:
            self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            self.client.on_connect = self._on_connect
            self.client.on_disconnect = self._on_disconnect
            self.client.on_message = self._on_message
            self.client.max_queued_messages_set(1000)
            self.client.reconnect_delay_set(1, 10)

    def start(self):
        if self.client:
            self.client.connect_async(self.host, self.port, keepalive=20)
            self.client.loop_start()

    def _on_connect(self, client, _userdata, _flags, reason_code, _properties):
        if reason_code.is_failure:
            return
        with self.lock:
            client.subscribe([("hec/energy/#", self.qos), ("hec/environment/#", self.qos),
                              ("hec/device/+/status", self.qos), ("hec/system/alerts", self.qos)])
            self.connected = True
            self._flush()

    def _on_disconnect(self, _client, _userdata, _flags, _reason_code, _properties):
        with self.lock:
            self.connected = False

    def _on_message(self, _client, _userdata, message):
        self.ingest(message.topic, message.payload)

    def ingest(self, topic, payload):
        if len(payload) > 8192:
            self.rejected += 1
            return
        try:
            data = Message.model_validate_json(payload)
            run_id, _, category, device_id = data.id.split(":")
            if (run_id, category, device_id) != (data.run_id, data.category, data.device_id) or data.topic != topic:
                raise ValueError("Message identity mismatch")
            if data.timestamp.tzinfo is None or len(data.values) > 24:
                raise ValueError("Invalid telemetry contract")
        except (ValidationError, ValueError):
            self.rejected += 1
            return
        if not self.store.save_message(topic, data.model_dump(mode="json")):
            self.duplicates += 1

    def _flush(self):
        while self.connected and self.pending:
            topic, payload = self.pending[0]
            if self.client.publish(topic, payload, qos=self.qos).rc != mqtt.MQTT_ERR_SUCCESS:
                break
            self.pending.popleft()

    def publish(self, message):
        topic, payload = message.topic, message.model_dump_json()
        if not self.client:
            self.ingest(topic, payload)
            return
        with self.lock:
            if len(self.pending) >= 1000:
                self.pending.popleft()
                self.dropped += 1
            self.pending.append((topic, payload))
            self._flush()

    def close(self):
        if self.client:
            self.client.disconnect()
            self.client.loop_stop()


class Gateway:
    def __init__(self, delivery, reader=memory_read):
        self.delivery, self.reader = delivery, reader
        self.delayed = deque()
        self.health = {}

    @staticmethod
    def message(snapshot, category, device, location, quality, values):
        return Message(id=f"{snapshot['run_id']}:{snapshot['tick']}:{category}:{device}",
                       run_id=snapshot["run_id"], timestamp=snapshot["timestamp"], device_id=device,
                       location_id=location, category=category, source="SIMULATED", quality=quality, values=values)

    async def poll(self, snapshot):
        tick, scenario = snapshot["tick"], snapshot["scenario"]
        rows = {row["id"]: row for row in snapshot["readings"]}
        while self.delayed and self.delayed[0][0] <= tick:
            self.delivery.publish(self.delayed.popleft()[1])
        for unit, device in METERS.items():
            location, device_id = device["location_id"], device["id"]
            quality = rows[device_id]["quality"]
            try:
                values = {}
                for address, field in REGISTER_MAPS[device["profile"]].items():
                    if field not in values:
                        values[field] = decode_float(await self.reader(snapshot, unit, address))
                if scenario == "delayed" and device_id == "meter-f2":
                    message = self.message(snapshot, "energy", device_id, location, "STALE", values)
                    self.delayed.append((tick + 2, message))
                elif scenario != "missing" or device_id != "meter-f2":
                    message = self.message(snapshot, "energy", device_id, location, quality, values)
                    self.delivery.publish(message)
                    if scenario == "duplicate" and device_id == "meter-f2":
                        self.delivery.publish(message)
                self.health[device_id] = {"online": True, "quality": quality, "last_poll": snapshot["timestamp"],
                                          "last_successful_poll": snapshot["timestamp"]}
            except (MeterError, ModbusException, OSError, TimeoutError) as error:
                self.health[device_id] = {"online": False, "quality": "STALE", "last_poll": snapshot["timestamp"],
                                          "last_successful_poll": self.health.get(device_id, {}).get("last_successful_poll"),
                                          "error": f"Virtual meter unavailable ({type(error).__name__})"}
            self.delivery.publish(self.message(snapshot, "status", device_id, location,
                                               self.health[device_id]["quality"], self.health[device_id]))
        for room in (row for row in rows.values() if row["kind"] == "room"):
            values = {key: room[key] for key in ("temperature_c", "humidity_pct", "illuminance_lux",
                                                  "motion_detected", "estimated_occupancy", "last_motion_at")}
            self.delivery.publish(self.message(snapshot, "environment", f"env-{room['id']}", room["id"],
                                               room["environment_quality"], values))
        lab = rows["dc-lab"]
        self.delivery.publish(self.message(snapshot, "energy", "dc-lab", "dc-lab", "GOOD",
                                           {key: lab[key] for key in ("active_power_w", "voltage_v", "current_a",
                                                                      "cumulative_import_energy_kwh")}))
        self.delivery.publish(self.message(snapshot, "status", "gateway", "b1", "GOOD",
                                           {"online": True, "heartbeat_at": datetime.now(UTC).isoformat(),
                                            "devices_online": sum(row["online"] for row in self.health.values())}))
