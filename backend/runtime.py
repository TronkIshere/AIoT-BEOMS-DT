import asyncio
import logging
import os
from collections import deque
from contextlib import suppress

from gateway.modbus import TcpBus, memory_read
from gateway.service import Delivery, Gateway
from simulation.engine import INTERVAL_SECONDS, Simulation

LOGGER = logging.getLogger(__name__)
ANALYTICS_WINDOW = 864


class Runtime:
    def __init__(self, store, *, transports=True):
        self.store = store
        self.simulation = Simulation()
        self.history = deque(self.simulation.initial, maxlen=ANALYTICS_WINDOW)
        self.replay_frames = None
        self.replay_index = 0
        self.store.start_run(self.simulation)
        self.delivery = Delivery(store, os.getenv("MQTT_HOST") if transports else None,
                                 int(os.getenv("MQTT_PORT", "1883")), int(os.getenv("MQTT_QOS", "1")))
        if self.delivery.qos not in {0, 1, 2}:
            raise ValueError("MQTT_QOS must be 0, 1, or 2")
        self.modbus_port = int(os.getenv("MODBUS_PORT", "0")) if transports else 0
        self.bus = None
        self.gateway = Gateway(self.delivery)
        self.lock = asyncio.Lock()
        self.task = None
        self.revision = 0
        self.analysis_cache = {}
        self.error = None

    async def start(self):
        self.delivery.start()
        if self.modbus_port:
            self.bus = TcpBus(lambda: self.simulation.current, self.modbus_port)
            await self.bus.start()
            self.gateway.reader = self.bus.read
        await self.gateway.poll(self.simulation.current)
        self.task = asyncio.create_task(self._clock(), name="hec-simulation-clock")

    async def close(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
        self.delivery.close()
        if self.bus:
            await self.bus.close()

    async def _clock(self):
        elapsed = 0.0
        loop = asyncio.get_running_loop()
        previous = loop.time()
        while True:
            await asyncio.sleep(.15)
            now = loop.time()
            async with self.lock:
                if self.simulation.running:
                    elapsed += (now - previous) * self.simulation.speed
                    if elapsed >= INTERVAL_SECONDS:
                        elapsed %= INTERVAL_SECONDS
                        try:
                            await self.step()
                        except Exception:
                            LOGGER.exception("Unable to advance simulation")
                            self.simulation.running = False
                            self.error = "Simulation paused after a storage or transport failure. See server logs."
                            self.revision += 1
                else:
                    elapsed = 0.0
                previous = now

    def snapshot(self):
        sim = self.simulation
        if self.replay_frames:
            frame = self.replay_frames[self.replay_index]
        else:
            frame = sim.current
        return {**frame, "status": {"running": sim.running, "speed": sim.speed, "replay": bool(self.replay_frames)},
                "revision": self.revision, "error": self.error}

    def current_history(self):
        return self.replay_frames[:self.replay_index + 1] if self.replay_frames else list(self.history)

    async def step(self):
        if self.replay_frames:
            if self.replay_index + 1 == len(self.replay_frames):
                self.simulation.running = False
            else:
                self.replay_index += 1
        else:
            state = self.simulation
            old = (state.tick, state.current, state.energy.copy(), state.last_motion.copy(), state.monthly_energy.copy())
            frame = state.advance()
            try:
                self.store.save_frames([frame])
            except Exception:
                state.tick, state.current, state.energy, state.last_motion, state.monthly_energy = old
                raise
            self.history.append(frame)
            await self.gateway.poll(frame)
            self.publish_alerts()
        self.analysis_cache.clear()
        self.revision += 1

    def publish_alerts(self):
        from ai import detect_anomalies

        snapshot = self.snapshot()
        anomalies = detect_anomalies(snapshot, list(self.history)[-36:])
        if anomalies:
            self.delivery.publish(self.gateway.message(snapshot, "alerts", "monitoring", "hec", "GOOD",
                                                       {"count": len(anomalies), "first": anomalies[0]["code"]}))

    async def reset(self, seed, scenario):
        simulation = Simulation(seed, scenario)
        self.store.start_run(simulation)
        self.simulation = simulation
        self.history = deque(self.simulation.initial, maxlen=ANALYTICS_WINDOW)
        self.replay_frames = None
        self.gateway = Gateway(self.delivery, self.bus.read if self.bus else memory_read)
        self.error = None
        self.analysis_cache.clear()
        await self.gateway.poll(simulation.current)
        self.publish_alerts()

    def replay(self, run_id):
        frames = self.store.history(run_id, 2_147_483_647, ANALYTICS_WINDOW)
        if not frames:
            return False
        self.replay_frames = frames
        self.replay_index = 0
        self.simulation.running = False
        self.analysis_cache.clear()
        return True
