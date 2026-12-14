# AIoT architecture and simulation data

```mermaid
flowchart LR
  S[Seeded simulation clock] --> F[Canonical snapshots]
  F --> M[Virtual meter profiles]
  M --> G[Gateway in process or Modbus TCP]
  G --> Q[In-process delivery or Mosquitto]
  Q --> DB[(Raw messages and receive timestamps)]
  F --> DB2[(Scenario runs and canonical snapshots)]
  DB2 --> A[FastAPI and numerical analytics]
  DB --> A
  A --> W[React dashboard and Three.js Twin]
  A --> D[Monitoring and read-only DataMate]
```

All members of a run share scenario ID, seed, tick and measurement timestamp. Core readings are simulation truth. Raw gateway records may be absent, repeated, delayed or stale because they represent attempted acquisition. The gateway diagnostics expose this difference and use the same meter selection IDs as the scene.

## Domain and design decisions

- `simulation/building.py` defines the building, nine modeled levels including B1, four regions per level, devices, topology and schedules. The room region labels and circuit topology are illustrative. Industry/real-building permissions and wiring are out of scope.
- The Python engine advances in 300 simulated seconds. The default seed is 42 and the replayable run begins on 1 June 2026 local time. Defaults present a precomputed day up to 08:00 for teaching scenarios or 18:00 for after-hours scenarios. Start, play, pause, step and speed changes are simulation-only. Replay reads persisted ticks and leaves live meter polling paused.
- Normal teaching runs from 07:30–18:00 ICT. Examination runs from 07:00–20:00. Weekend and holiday use explicit scope restrictions. Occupancy, daylight and outdoor weather drive synthetic cooling, lighting, plugs, ventilation, elevator, server and standby. The model uses fixture parameters and a seeded per-tick pseudo-random generator, not fitted building data.
- One app lifespan owns clock, optional TCP server/gateway client, broker delivery and database connection. Use one Uvicorn worker for a local run. Schedules, device catalog, meters and scenario definitions load from code, while raw messages, snapshots, derived results and run metadata persist separately.
- PostgreSQL is used with Compose. SQLite is the lightweight default. Both apply numbered SQL migrations. Persistence records UTC measurement and wall-clock receive times. UI formats timestamps in Ho Chi Minh City time. The in-memory analysis window is bounded to 864 snapshots. Historical plots/exports expose up to 288 samples per request. Replay exposes the latest 864 ticks of a saved run. Recent runs are listed with seed and start time.
- HTTP + SSE carries current state. The frontend loads one Twin scene only when needed. A device error affects acquisition state and flags, while the authoritative model continues to track simulated load.

## Units, aggregation and quality

| Field | Meaning |
| --- | --- |
| `active_power_w`, `reactive_power_var`, `apparent_power_va` | Real, reactive and apparent power in SI units |
| `voltage_v`, `current_a`, `phase_current_a`, `frequency_hz`, `power_factor` | AC voltage is line-to-neutral. On a three-phase scope current is the mean absolute phase current, with individual phases available. DC leaves AC-only fields null. |
| `interval_energy_kwh` | Trailing 300-second contribution up to the timestamp. Zero for the first tick. |
| `cumulative_import_energy_kwh` | Counter within the scenario run. Starts at zero and never decreases within a forward run. |
| `monthly_import_energy_kwh` | Contribution within the current ICT calendar month since the run began. Resets at the ICT month boundary. |
| `source`, `quality`, `environment_quality` | Historical samples retain `SIMULATED` provenance, including during replay. Quality and replay mode are separate. Invalid values are filtered from indoor temperature charts and aggregates. Reports count local-day interval ends after midnight, excluding the interval that ended exactly at the start of the day. |
| `motion_detected`, `last_motion_at`, `estimated_occupancy`, `scheduled_occupancy`, confidence and source | Motion is a simulated event. Occupancy is an independent schedule-and-usage estimate. |

For a single phase, P = V × I × PF. The balanced three-phase equivalent uses P = √3 × V(line-to-line) × I × PF. The phase-imbalance example partitions aggregate apparent power among three phases. Q is derived from S² − P², with inductive Q assumed positive. AC roll-ups sum P and Q and recompute S and PF. DC uses P = V × I. Interval kWh = W × seconds ÷ 3,600,000. Floor totals sum room intervals, and building totals sum floors. The virtual meter profiles mirror their parent readings and are excluded from that sum.

## Kịch bản và tín hiệu

| Family | Examples and expected observations |
| --- | --- |
| Lịch sử dụng | Normal, weekend, holiday, exam, high occupancy, empty scheduled room, unexpected usage. Review scheduled versus estimated occupancy and the matching lighting/HVAC/plug demand. |
| Thời tiết và tải | Hot weather, increased cooling demand, lights/cooling left on, standby, sudden spike, high baseline, demand limit. Review the load split, peak, off-hours recommendations and current counterfactual assumptions. |
| Điện AC | Phase imbalance, low PF and voltage deviation change defined numerical channels and activate matching detection rules. |
| Cảm biến và đường truyền | Meter/environment offline, frozen/invalid sensor, missing, duplicate and delayed messages. Check the different quality fields, gateway status, dedup count, and measurement/receive time. Reload Normal to return to normal transport assumptions. |

Detailed scenario IDs and descriptions are in [scenarios.py](../simulation/scenarios.py). The 60 kW default demand limit is a scenario parameter above the normal profile’s sampled daily maximum in the test baseline. It is not a surveyed electrical rating.

## API surfaces

`/api/catalog` gives the shared identifiers. `/api/energy/current`, `history`, `summary`, and `daily` serve electrical data. `/api/environment`, `/api/devices`, and `/api/telemetry` expose sensor and gateway states. `/api/simulation` accepts only clock, seed, scenario and replay controls. `/api/events` streams revisions. `/api/forecast`, `/api/anomalies`, `/api/monitoring`, `/api/datamate`, `/api/optimization`, and `/api/export` cover the analytical and report surfaces.

The browser app accepts loopback hosts. Cross-site browser POSTs from non-local origins are rejected. There is no actuator, GPIO, external Modbus client or control topic exposed. Compose keeps PostgreSQL and Mosquitto private to its network and Modbus loopback-only inside the workspace container.
