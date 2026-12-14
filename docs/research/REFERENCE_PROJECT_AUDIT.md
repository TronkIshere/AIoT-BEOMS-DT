# Reference project and proposal audit

## Local project sources

The two Word documents and both PowerPoint decks were parsed as OOXML, including tables and slide text. Embedded images were inspected together with the repository diagram. The requested WebP is represented here by `mermaid-diagram.png` and a matching figure embedded in the technical proposal.

| Source | Requirements carried forward |
| --- | --- |
| Technical implementation proposal | Layered metering, device quality, MQTT, normalized database, chronological forecasting, baseline comparison and human-reviewed recommendations |
| Presentation narration | Meter collection and periodic transmission, inspected time and quality, near-live charts, and limits on commissioning and energy-saving claims |
| First proposal slide deck | Energy and environmental signals, historical trends, early anomaly detection, and one authorized pilot area as future work |
| QLNLVHU slide deck and graphics | Four headline metrics, an interval graph and location distribution, closed-loop human review, and a staged research plan |
| Architecture figure | Three- and single-phase CT measurement, an isolated RS485 interface, Pi 5, PIR/SHT31/BH1750, and a separate 12 V DC bench |

The prose names ESP32 as an acquisition option and FastAPI or Django as the backend. This workspace selects Pi 5 as the reference gateway, documents ESP32-S3 as an alternative, and uses FastAPI. The ambiguous `energy_kwh` field is represented by distinct interval and cumulative fields. A PIR flag is separate from estimated occupancy. The DC bench uses an INA226 profile and is outside the building AC totals.

## Microalgae software reference

Inspected the existing local `AI-DBAQMS-MBN/experiment_page` tree on reference commit `21e099d`, with its README, Vite and Playwright configuration, domain and store, viewport, scene parts, inspector, styles, and acceptance notes. The reference application provides a useful engineering layout with an interactive scene, camera framing, selected-part inspection, schematic lines, initial presets, one simulation clock and browsable telemetry. Its apps and original assets remain in the separate reference repo.

This implementation carries over the architectural ideas: one authoritative simulation state, small visual mode controls, a context-sensitive inspector, documented assumptions and reproducible browser checks. Energy topology, case-study geometry, electrical telemetry, models and UI copy are specific to HEC. The AI research follows the analytical-first and structured-tool pattern documented in [AI.md](../AI.md).

## Dependency and repository decisions

| Candidate | Decision |
| --- | --- |
| [Three.js](https://threejs.org/docs/), [React Three Fiber](https://r3f.docs.pmnd.rs/) and Drei | Procedural architectural geometry, shared meshes, camera controls, picking and an accessible HTML control surface |
| [FastAPI](https://fastapi.tiangolo.com/tutorial/) and [Pydantic](https://docs.pydantic.dev/) | Typed validation, OpenAPI, lifecycle and one HTTP service. Django would duplicate the framework boundary. |
| [PyModbus](https://github.com/pymodbus-dev/pymodbus) | Standards-oriented TCP server and gateway client. The known virtual profiles stay in a single project mapping. |
| [sdm_modbus](https://github.com/nmakel/sdm_modbus), [device-simulator](https://github.com/srcfl/device-simulator), [SDM120M-emulator](https://github.com/pacioc389/SDM120M-emulator) and [SDM Energy Meter](https://github.com/reaper7/SDM_Energy_Meter) | Candidate reference implementations. No code or register authority imported from these projects. |
| [Mosquitto](https://mosquitto.org/) and [Paho](https://eclipse.dev/paho/files/paho.mqtt.python/html/client.html) | Real broker and MQTT client for Compose. Direct delivery shares message validation and deduplication for the lightweight mode. |
| [PostgreSQL](https://www.postgresql.org/docs/current/) and SQLite | SQL migrations and separate persisted snapshots, messages and derived results. No time-series extension is needed for the current local workload. |

Architectural source attribution, building dimensions and visual limitations are in [HEC_ARCHITECTURE.md](../HEC_ARCHITECTURE.md).
