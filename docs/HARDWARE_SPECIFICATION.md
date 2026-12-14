# Hardware references and virtual transport

## Acquisition decisions

| Device | Research reference and modeled role |
| --- | --- |
| Raspberry Pi 5 | Reference Linux gateway for isolated USB–RS485 and local network transport. The workspace models polling, status and transport, not Pi boot, firmware or pin state. [Raspberry Pi hardware docs](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html) |
| ESP32-S3 | Possible sensor acquisition endpoint with embedded firmware and separate communications design. A Linux gateway is the chosen research host. Pi Zero 2 W may suit fewer acquisition streams. Industrial isolated RS485 modules need their own isolation, protocol and resource evaluation. [ESP-IDF guide](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/index.html) |
| SDM630MCT and SDM120CTM | Three-phase building/main and floor meter profile, and a single-phase classroom branch profile. Simulated currents are primary-side values rather than a commissioned CT ratio. Confirm exact hardware revision and register map during any separately authorized measurement study. [Eastron document index](https://www.eastrongroup.com/download/) |
| SHT31, BH1750 and PIR | Humidity/temperature, illuminance and motion. Dashboard values are simulated. The SHT40 and VEML7700 are alternative environment profiles requiring calibration and interface verification. [Sensirion SHT31](https://sensirion.com/products/catalog/SHT31-DIS-B), [SHT40](https://sensirion.com/products/catalog/SHT40), [VEML7700](https://www.vishay.com/en/product/84286/) |
| INA226, LED and DC fan | Separate 12 V DC energy model. INA226 refers to a shunt-based I²C monitor. The application renders the MOSFET-based proposal as a schematic device and exposes no real control channel. [TI INA226](https://www.ti.com/product/INA226) |

The diagram models an illustrative AC incoming supply, MDB, riser, floor meters and branch loads. CTs and isolated RS485 are AC reference equipment. The bench has its own source and counter. The 3D cables represent logical routes and branch states. They carry no as-built, conductor selection, installation or safety certification claim.

## Read-only virtual Modbus map

The addresses below are **zero-based PDU offsets**. Eastron reference display addresses are obtained by adding 30001. Each value occupies two 16-bit input registers. Function 04 reads IEEE-754 float32, byte order ABCD, high word first. The subset is verified against public documentation and the simulator tests. Serial RTU timing and physical RS485 are outside the TCP emulator.

| Profile | Offsets and fields |
| --- | --- |
| SDM630MCT | 0/2/4 phase voltage (V), 6/8/10 phase current (A), 42 mean voltage, 46 mean current, 52 active power (W), 56 apparent power (VA), 60 reactive power (var), 62 PF, 70 frequency (Hz), 72 cumulative import (kWh) |
| SDM120CTM | 0 voltage (V), 6 current (A), 12 active power (W), 18 apparent power (VA), 24 reactive power (var), 30 PF, 70 frequency (Hz), 72 cumulative import (kWh) |

Unit 1 is the main meter, 2–10 are B1 and F1–F8, and 11 is the Classroom 2A branch. Missing addresses and unsupported functions produce an exception. Offline and unknown virtual units produce gateway errors. The TCP client read timeout is 300 ms and retries are disabled. The in-process mode passes both profiles through the same word and decode path. [Modbus Organization protocol](https://www.modbus.org/modbus-specifications), [SDM630MCT manufacturer protocol](https://www.eastroneurope.com/images/uploads/products/protocol/SDM630MCT-RJ_MODBUS_Protocol%C2%A0V1.6.pdf), [SDM120CTM mapping cross-check](https://proxus.io/tools/modbus-register-maps/eastron/sdm120ct-m/)

## MQTT, timestamps and buffering

Publish paths are `hec/energy/{location_id}/{device_id}`, `hec/environment/{location_id}/{device_id}`, `hec/device/{device_id}/status` and `hec/system/alerts`. QoS is configurable with a default of 1. Each message identifies run, tick, category and device, includes synthetic provenance and normalized values, and records simulated measurement and wall-clock receipt independently. Invalid topic/JSON/identity combinations are rejected. The database suppresses duplicate IDs. An in-memory buffer holds at most 1,000 client messages while disconnected and reports dropped messages if it fills. The compose network leaves the anonymous demo broker inaccessible through host ports. [MQTT specification](https://docs.oasis-open.org/mqtt/mqtt/v3.1.1/mqtt-v3.1.1.html), [Mosquitto listener configuration](https://mosquitto.org/man/mosquitto-conf-5.html)
