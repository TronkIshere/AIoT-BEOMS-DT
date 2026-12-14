CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS domain_entities (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    document TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scenario_runs (
    id TEXT PRIMARY KEY,
    scenario TEXT NOT NULL,
    seed INTEGER NOT NULL,
    started_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
    run_id TEXT NOT NULL REFERENCES scenario_runs(id),
    tick INTEGER NOT NULL,
    measurement_at TEXT NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (run_id, tick)
);
CREATE TABLE IF NOT EXISTS gateway_messages (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    measurement_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    document TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS gateway_messages_run ON gateway_messages (run_id, measurement_at);
CREATE TABLE IF NOT EXISTS derived_results (
    run_id TEXT NOT NULL REFERENCES scenario_runs(id),
    tick INTEGER NOT NULL,
    kind TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (run_id, tick, kind, scope_id)
);
