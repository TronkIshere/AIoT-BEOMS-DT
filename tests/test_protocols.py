import asyncio
import socket

import pytest
from pymodbus.constants import ExcCodes

from backend.storage import Store
from gateway.modbus import MeterError, TcpBus, decode_float, read_words
from gateway.service import Delivery, Gateway
from simulation.engine import Simulation


def test_register_addresses_and_exceptions():
    frame = Simulation(warmup=False).current
    assert decode_float(read_words(frame, 1, 52, 2)) == pytest.approx(frame["readings"][0]["active_power_w"])
    branch = next(row for row in frame["readings"] if row["id"] == "branch-f2-class-a")
    assert decode_float(read_words(frame, 11, 12, 2)) == pytest.approx(branch["active_power_w"])
    for unit, address, count, function, code in [(1, 50, 2, 4, ExcCodes.ILLEGAL_ADDRESS),
                                                  (11, 12, 126, 4, ExcCodes.ILLEGAL_VALUE),
                                                  (1, 0, 2, 6, ExcCodes.ILLEGAL_FUNCTION),
                                                  (240, 0, 2, 4, ExcCodes.GATEWAY_NO_RESPONSE)]:
        with pytest.raises(MeterError) as failure:
            read_words(frame, unit, address, count, function)
        assert failure.value.code == code


def test_pymodbus_tcp_loopback():
    async def check():
        frame = Simulation(warmup=False).current
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        bus = TcpBus(lambda: frame, port)
        await bus.start()
        try:
            assert read_words(frame, 1, 0, 2) == await bus.read(frame, 1, 0)
            assert read_words(frame, 11, 12, 2) == await bus.read(frame, 11, 12)
            with pytest.raises(MeterError) as err:
                await bus.read(frame, 1, 44)
            assert err.value.code == ExcCodes.ILLEGAL_ADDRESS
            denied = await bus.client.write_register(0, 1, device_id=1)
            assert denied.isError()
        finally:
            await bus.close()

    asyncio.run(check())


def test_delivery_delayed_messages_and_message_identity():
    store = Store(":memory:")
    delivery = Delivery(store)
    gateway = Gateway(delivery)
    simulation = Simulation(scenario="duplicate", warmup=False)
    try:
        asyncio.run(gateway.poll(simulation.current))
        assert delivery.duplicates == 1
        assert [row for row in store.latest_messages(simulation.run_id, 100) if row["device_id"] == "meter-f2" and row["category"] == "energy"]
        delivery.ingest("hec/system/alerts", "{}")
        assert delivery.rejected == 1
        delayed = Simulation(scenario="delayed", warmup=False)
        asyncio.run(gateway.poll(delayed.current))
        asyncio.run(gateway.poll(delayed.advance()))
        assert not [row for row in store.latest_messages(delayed.run_id, 150) if row["device_id"] == "meter-f2" and row["category"] == "energy"]
        asyncio.run(gateway.poll(delayed.advance()))
        released = [row for row in store.latest_messages(delayed.run_id, 220) if row["device_id"] == "meter-f2" and row["category"] == "energy"]
        assert len(released) == 1 and ":0:energy:" in released[0]["id"]
    finally:
        delivery.close()
        store.close()
