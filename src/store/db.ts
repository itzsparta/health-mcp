import type { MetricKey } from "../metrics/catalog";
import type { SeriesMap } from "../metrics/flags";
import type { Activity, DailyRow, SourceName, SourceResult } from "../sources/types";

export async function upsertDaily(db: D1Database, rows: DailyRow[]): Promise<void> {
  if (!rows.length) return;
  const stmt = db.prepare(
    "INSERT INTO daily_metric (day, metric, value, source) VALUES (?1, ?2, ?3, ?4) " +
      "ON CONFLICT (day, metric) DO UPDATE SET value = excluded.value, source = excluded.source",
  );
  await db.batch(rows.map((r) => stmt.bind(r.day, r.metric, r.value, r.source)));
}

export async function writeResult(db: D1Database, r: SourceResult, nowS: number): Promise<void> {
  await upsertDaily(db, r.daily);
  const stmts: D1PreparedStatement[] = [];
  const body = db.prepare(
    "INSERT OR REPLACE INTO body_measure (ts, weight_kg, fat_pct, fat_kg, muscle_kg, water_pct, bone_kg, visceral) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
  );
  for (const b of r.body) stmts.push(body.bind(b.ts, b.weight_kg, b.fat_pct, b.fat_kg, b.muscle_kg, b.water_pct, b.bone_kg, b.visceral));
  const act = db.prepare(
    "INSERT OR REPLACE INTO activity (id, start_ts, type, duration_s, distance_m, avg_hr, max_hr, calories, training_load, aerobic_te, anaerobic_te) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
  );
  for (const a of r.activities) {
    stmts.push(act.bind(a.id, a.start_ts, a.type, a.duration_s, a.distance_m, a.avg_hr, a.max_hr, a.calories, a.training_load, a.aerobic_te, a.anaerobic_te));
  }
  const raw = db.prepare("INSERT OR REPLACE INTO raw_payload (source, endpoint, day, fetched_at, json) VALUES (?1, ?2, ?3, ?4, ?5)");
  for (const w of r.raw) stmts.push(raw.bind(w.source, w.endpoint, w.day, nowS, w.json));
  if (stmts.length) await db.batch(stmts);
}

export async function getSeries(db: D1Database, metrics: MetricKey[], from: string, to: string): Promise<SeriesMap> {
  const out: SeriesMap = {};
  for (const m of metrics) out[m] = [];
  if (!metrics.length) return out;
  const placeholders = metrics.map((_, i) => `?${i + 3}`).join(", ");
  const { results } = await db
    .prepare(`SELECT day, metric, value FROM daily_metric WHERE day BETWEEN ?1 AND ?2 AND metric IN (${placeholders}) ORDER BY day`)
    .bind(from, to, ...metrics)
    .all<{ day: string; metric: MetricKey; value: number }>();
  for (const r of results) out[r.metric]!.push({ day: r.day, value: r.value });
  return out;
}

export async function getActivities(db: D1Database, fromS: number, toS: number): Promise<Activity[]> {
  const { results } = await db
    .prepare("SELECT * FROM activity WHERE start_ts >= ?1 AND start_ts < ?2 ORDER BY start_ts")
    .bind(fromS, toS)
    .all<Activity>();
  return results;
}

export async function getProfile(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM profile").all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

export async function setProfile(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare("INSERT INTO profile (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
}

export interface SyncLogEntry { run_at: number; source: SourceName; day: string; status: string; error: string | null }

export async function logSync(db: D1Database, entries: SyncLogEntry[]): Promise<void> {
  if (!entries.length) return;
  const stmt = db.prepare("INSERT INTO sync_log (run_at, source, day, status, error) VALUES (?1, ?2, ?3, ?4, ?5)");
  await db.batch(entries.map((e) => stmt.bind(e.run_at, e.source, e.day, e.status, e.error)));
}

export interface SourceStatus {
  source: SourceName;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
  lastOkDay: string | null;
}

export async function statusBySource(db: D1Database): Promise<SourceStatus[]> {
  const out: SourceStatus[] = [];
  for (const source of ["garmin", "withings", "basicfit"] as const) {
    const last = await db
      .prepare("SELECT run_at, status, error FROM sync_log WHERE source = ?1 ORDER BY run_at DESC, day DESC LIMIT 1")
      .bind(source)
      .first<{ run_at: number; status: string; error: string | null }>();
    const ok = await db
      .prepare("SELECT MAX(day) AS day FROM sync_log WHERE source = ?1 AND status = 'ok'")
      .bind(source)
      .first<{ day: string | null }>();
    out.push({
      source,
      lastRunAt: last?.run_at ?? null,
      lastStatus: last?.status ?? null,
      lastError: last?.error ?? null,
      lastOkDay: ok?.day ?? null,
    });
  }
  return out;
}

export async function lastRunAt(db: D1Database): Promise<number | null> {
  const r = await db.prepare("SELECT MAX(run_at) AS t FROM sync_log").first<{ t: number | null }>();
  return r?.t ?? null;
}
