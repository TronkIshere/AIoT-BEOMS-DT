from struct import pack, unpack

from pymodbus.client import AsyncModbusTcpClient
from pymodbus.constants import ExcCodes
from pymodbus.server import ModbusTcpServer
from pymodbus.simulator import DataType, SimData, SimDevice

from simulation.building import DEVICES

REGISTER_MAPS = {
    "SDM630MCT": {
        0: "voltage_v", 2: "voltage_v", 4: "voltage_v", 6: "phase_a_current_a",
        8: "phase_b_current_a", 10: "phase_c_current_a", 42: "voltage_v", 46: "current_a",
        52: "active_power_w", 56: "apparent_power_va", 60: "reactive_power_var",
        62: "power_factor", 70: "frequency_hz", 72: "cumulative_import_energy_kwh",
    },
    "SDM120CTM": {
        0: "voltage_v", 6: "current_a", 12: "active_power_w", 18: "apparent_power_va",
        24: "reactive_power_var", 30: "power_factor", 70: "frequency_hz",
        72: "cumulative_import_energy_kwh",
    },
}
METERS = {device["unit"]: device for device in DEVICES if "unit" in device}
PHASE_FIELDS = {f"phase_{phase}_current_a": index for index, phase in enumerate("abc")}


class MeterError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def read_words(snapshot, unit, address, count, function=4):
    if function != 4:
        raise MeterError(ExcCodes.ILLEGAL_FUNCTION, "Only input registers are available")
    if not 1 <= count <= 125:
        raise MeterError(ExcCodes.ILLEGAL_VALUE, "Register count outside Modbus limits")
    if unit not in METERS:
        raise MeterError(ExcCodes.GATEWAY_NO_RESPONSE, "Unknown virtual meter")
    meter = METERS[unit]
    row = next(row for row in snapshot["readings"] if row["id"] == meter["id"])
    if not row.get("online", True):
        raise MeterError(ExcCodes.GATEWAY_NO_RESPONSE, "Virtual meter offline")
    words = []
    for register in range(address, address + count):
        base = register - register % 2
        name = REGISTER_MAPS[meter["profile"]].get(base)
        if name is None:
            raise MeterError(ExcCodes.ILLEGAL_ADDRESS, "Unmapped input register")
        value = row["phase_current_a"][PHASE_FIELDS[name]] if name in PHASE_FIELDS else row[name]
        words.append(unpack(">HH", pack(">f", value))[register % 2])
    return words


def decode_float(words):
    return unpack(">f", pack(">HH", *words))[0]


def simulated_device(unit, snapshot_provider):
    async def action(function, base, address, count, registers, _write_values):
        try:
            registers[address - base:address - base + count] = read_words(
                snapshot_provider(), unit, address, count, function,
            )
        except MeterError as error:
            return error.code
        return None

    bits = [SimData(0, values=False, datatype=DataType.BITS, readonly=True)]
    holding = [SimData(0, datatype=DataType.REGISTERS, readonly=True)]
    return SimDevice(unit, (bits, bits, holding, [SimData(0, 74, datatype=DataType.REGISTERS, readonly=True)]),
                     action=action)


class TcpBus:
    def __init__(self, provider, port):
        self.server = ModbusTcpServer([simulated_device(unit, provider) for unit in METERS],
                                      address=("127.0.0.1", port), ignore_missing_devices=False)
        self.client = AsyncModbusTcpClient("127.0.0.1", port=port, timeout=.3, retries=0)

    async def start(self):
        await self.server.serve_forever(background=True)
        if not await self.client.connect():
            await self.close()
            raise RuntimeError("Virtual Modbus endpoint unavailable")

    async def read(self, _snapshot, unit, address):
        response = await self.client.read_input_registers(address, count=2, device_id=unit)
        if response.isError():
            raise MeterError(response.exception_code, "Virtual Modbus read failed")
        return response.registers

    async def close(self):
        self.client.close()
        await self.server.shutdown()


async def memory_read(snapshot, unit, address):
    return read_words(snapshot, unit, address, 2)
