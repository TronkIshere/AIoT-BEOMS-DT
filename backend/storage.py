import json
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock

from simulation.building import BUILDING, DEVICES, FLOORS, SCHEDULES, TOPOLOGY
from simulation.scenarios import SCENARIOS

MIGRATIONS = Path(__file__).resolve().parents[1] / "database" / "migrations"


def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


class Store:
    def __init__(self, target):
        self.lock = RLock()
        self.postgres = target.startswith(("postgresql://", "postgres://"))
        if self.postgres:
            import psycopg

            self.connection = psycopg.connect(target, connect_timeout=5)
        else:
            if target != ":memory:":
                Path(target).parent.mkdir(parents=True, exist_ok=True)
            self.connection = sqlite3.connect(target, check_same_thread=False)
            self.connection.execute("PRAGMA foreign_keys = ON")
            self.connection.execute("PRAGMA journal_mode = WAL")
        self.migrate()
        self._seed_domain()

    def _sql(self, statement):
        return statement.replace("?", "%s") if self.postgres else statement

    def migrate(self):
        self._write("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY)")
        applied = {row[0] for row in self._query("SELECT version FROM schema_migrations")}
        for path in sorted(MIGRATIONS.glob("*.sql")):
            if path.stem in applied:
                continue
            with self.lock, closing(self.connection.cursor()) as cursor:
                try:
                    for statement in path.read_text(encoding="utf-8").split(";"):
                        if statement.strip():
                            cursor.execute(statement)
                    cursor.execute(self._sql("INSERT INTO schema_migrations VALUES (?)"), (path.stem,))
                    self.connection.commit()
                except Exception:
                    self.connection.rollback()
                    raise

    def _seed_domain(self):
        entities = [(BUILDING["id"], "building", BUILDING)]
        entities.extend((floor["id"], "floor", floor) for floor in FLOORS)
        entities.extend((room["id"], "room", room) for floor in FLOORS for room in floor["rooms"])
        entities.extend((device["id"], "device", device) for device in DEVICES)
        entities.extend((f"scenario:{name}", "scenario", config) for name, config in SCENARIOS.items())
        entities.extend([("topology", "topology", TOPOLOGY), ("schedule", "schedule", SCHEDULES),
                         ("model-runtime", "model", {"mode": "deterministic", "checkpoint": None})])
        self._many("INSERT INTO domain_entities VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET "
                   "kind=excluded.kind, document=excluded.document",
                   [(key, kind, json_text(item)) for key, kind, item in entities])

    def _write(self, statement, args=()):
        with self.lock, closing(self.connection.cursor()) as cursor:
            try:
                cursor.execute(self._sql(statement), args)
                self.connection.commit()
                return cursor.rowcount
            except Exception:
                self.connection.rollback()
                raise

    def _many(self, statement, args):
        with self.lock, closing(self.connection.cursor()) as cursor:
            try:
                cursor.executemany(self._sql(statement), args)
                self.connection.commit()
            except Exception:
                self.connection.rollback()
                raise

    def _query(self, statement, args=()):
        with self.lock, closing(self.connection.cursor()) as cursor:
            try:
                cursor.execute(self._sql(statement), args)
                return cursor.fetchall()
            finally:
                self.connection.rollback()

    def start_run(self, simulation):
        with self.lock, closing(self.connection.cursor()) as cursor:
            try:
                cursor.execute(self._sql("INSERT INTO scenario_runs VALUES (?, ?, ?, ?)"),
                               (simulation.run_id, simulation.scenario, simulation.seed, datetime.now(UTC).isoformat()))
                cursor.executemany(self._sql("INSERT INTO snapshots VALUES (?, ?, ?, ?)"),
                                   self._frame_rows(simulation.initial))
                self.connection.commit()
            except Exception:
                self.connection.rollback()
                raise

    @staticmethod
    def _frame_rows(frames):
        return [(frame["run_id"], frame["tick"], frame["timestamp"], json_text(frame)) for frame in frames]

    def save_frames(self, frames):
        self._many("INSERT INTO snapshots VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", self._frame_rows(frames))

    def history(self, run_id, tick, limit):
        rows = self._query("SELECT document FROM snapshots WHERE run_id=? AND tick<=? ORDER BY tick DESC LIMIT ?",
                           (run_id, tick, limit))
        return [json.loads(row[0]) for row in reversed(rows)]

    def frame(self, run_id, tick):
        rows = self._query("SELECT document FROM snapshots WHERE run_id=? AND tick=?", (run_id, tick))
        return json.loads(rows[0][0]) if rows else None

    def runs(self):
        rows = self._query("SELECT id, scenario, seed, started_at FROM scenario_runs ORDER BY started_at DESC LIMIT 30")
        return [dict(zip(("id", "scenario", "seed", "started_at"), row)) for row in rows]

    def save_message(self, topic, message):
        return self._write("INSERT INTO gateway_messages VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", (
            message["id"], message["run_id"], topic, message["timestamp"], datetime.now(UTC).isoformat(),
            json_text(message),
        )) == 1

    def latest_messages(self, run_id, limit=15):
        rows = self._query("SELECT topic, received_at, document FROM gateway_messages WHERE run_id=? "
                           "ORDER BY received_at DESC LIMIT ?", (run_id, limit))
        return [{"topic": topic, "received_at": received_at, **json.loads(item)}
                for topic, received_at, item in rows]

    def save_result(self, snapshot, kind, scope_id, data):
        self._write("INSERT INTO derived_results VALUES (?, ?, ?, ?, ?) ON CONFLICT "
                    "(run_id,tick,kind,scope_id) DO UPDATE SET document=excluded.document",
                    (snapshot["run_id"], snapshot["tick"], kind, scope_id, json_text(data)))

    def close(self):
        self.connection.close()
