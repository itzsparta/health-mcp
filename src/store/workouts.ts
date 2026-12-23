import { z } from "zod";

// Carnet de musculation : schémas de synchro (app Muscu) et requêtes D1.
// Dernière écriture gagne, sur `updated_at` (ms, horloge de l'app). `server_ts` (ms, horloge du Worker) sert de curseur.

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const label = z.string().trim().min(1).max(100);
const stamp = z.number().int().min(0).max(8_000_000_000_000);

export const SET_KINDS = ["normal", "warmup", "drop", "failure"] as const;

export const exerciseSchema = z.object({
  id,
  name: label,
  muscle: z.string().trim().min(1).max(30).default("autre"),
  equipment: z.string().trim().min(1).max(30).default("autre"),
  notes: z.string().max(500).default(""),
  updated_at: stamp,
  deleted: z.boolean().default(false),
});

export const routineSchema = z.object({
  id,
  name: label,
  items: z.array(z.object({ exercise_id: id, sets: z.number().int().min(1).max(20), superset: z.number().int().min(0).max(99).optional() })).max(40),
  updated_at: stamp,
  deleted: z.boolean().default(false),
});

export const setSchema = z.object({
  exercise_id: id,
  kind: z.enum(SET_KINDS).default("normal"),
  weight_kg: z.number().min(0).max(1000).nullable().default(null),
  reps: z.number().int().min(0).max(1000).nullable().default(null),
  rpe: z.number().min(1).max(10).nullable().default(null),
  /** Groupe de superset de l'exercice (null = seul). */
  superset: z.number().int().min(0).max(99).nullable().default(null),
});

export const workoutSchema = z.object({
  id,
  name: z.string().trim().max(100).default(""),
  start_ts: z.number().int().min(0).max(8_000_000_000),
  end_ts: z.number().int().min(0).max(8_000_000_000).nullable().default(null),
  notes: z.string().max(2000).default(""),
  sets: z.array(setSchema).max(300).default([]),
  updated_at: stamp,
  deleted: z.boolean().default(false),
});

export const syncSchema = z.object({
  since: z.number().int().min(0).default(0),
  exercises: z.array(exerciseSchema).max(2000).default([]),
  routines: z.array(routineSchema).max(500).default([]),
  workouts: z.array(workoutSchema).max(500).default([]),
});

export type Exercise = z.infer<typeof exerciseSchema>;
export type Routine = z.infer<typeof routineSchema>;
export type WorkoutSet = z.infer<typeof setSchema>;
export type Workout = z.infer<typeof workoutSchema>;
export type SyncRequest = z.infer<typeof syncSchema>;

export interface SyncResponse {
  cursor: number;
  applied: { exercises: number; routines: number; workouts: number };
  exercises: Exercise[];
  routines: Routine[];
  workouts: Workout[];
}

/** `updated_at` déjà stockés pour ces identifiants (une seule requête, sans limite de paramètres). */
async function storedStamps(db: D1Database, table: "exercise" | "routine" | "workout", ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { results } = await db
    .prepare(`SELECT id, updated_at FROM ${table} WHERE id IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(ids))
    .all<{ id: string; updated_at: number }>();
  return new Map(results.map((r) => [r.id, r.updated_at]));
}

/** Ne garde que les écritures plus récentes que la version stockée (et la dernière en cas de doublon dans le lot). */
async function newer<T extends { id: string; updated_at: number }>(db: D1Database, table: "exercise" | "routine" | "workout", rows: T[]): Promise<T[]> {
  const latest = new Map<string, T>();
  for (const r of rows) if ((latest.get(r.id)?.updated_at ?? -1) < r.updated_at) latest.set(r.id, r);
  const stored = await storedStamps(db, table, [...latest.keys()]);
  return [...latest.values()].filter((r) => (stored.get(r.id) ?? -1) < r.updated_at);
}

export async function applySync(db: D1Database, req: SyncRequest, nowMs: number): Promise<SyncResponse> {
  const exercises = await newer(db, "exercise", req.exercises);
  const routines = await newer(db, "routine", req.routines);
  const workouts = await newer(db, "workout", req.workouts);

  const stmts: D1PreparedStatement[] = [];
  const ex = db.prepare("INSERT OR REPLACE INTO exercise (id, name, muscle, equipment, updated_at, server_ts, deleted, notes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)");
  for (const e of exercises) stmts.push(ex.bind(e.id, e.name, e.muscle, e.equipment, e.updated_at, nowMs, e.deleted ? 1 : 0, e.notes));
  const ro = db.prepare("INSERT OR REPLACE INTO routine (id, name, items_json, updated_at, server_ts, deleted) VALUES (?1, ?2, ?3, ?4, ?5, ?6)");
  for (const r of routines) stmts.push(ro.bind(r.id, r.name, JSON.stringify(r.items), r.updated_at, nowMs, r.deleted ? 1 : 0));
  const wo = db.prepare("INSERT OR REPLACE INTO workout (id, name, start_ts, end_ts, notes, updated_at, server_ts, deleted) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)");
  const delSets = db.prepare("DELETE FROM workout_set WHERE workout_id = ?1");
  const st = db.prepare("INSERT INTO workout_set (workout_id, idx, exercise_id, kind, weight_kg, reps, rpe, superset) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)");
  for (const w of workouts) {
    stmts.push(wo.bind(w.id, w.name, w.start_ts, w.end_ts, w.notes, w.updated_at, nowMs, w.deleted ? 1 : 0));
    stmts.push(delSets.bind(w.id));
    if (!w.deleted) w.sets.forEach((s, i) => stmts.push(st.bind(w.id, i, s.exercise_id, s.kind, s.weight_kg, s.reps, s.rpe, s.superset)));
  }
  // D1 exécute un batch dans une transaction : tout ou rien.
  for (let i = 0; i < stmts.length; i += 1000) await db.batch(stmts.slice(i, i + 1000));

  return {
    cursor: nowMs,
    applied: { exercises: exercises.length, routines: routines.length, workouts: workouts.length },
    ...(await changesSince(db, req.since, nowMs)),
  };
}

/** Tout ce qui a été écrit après `since` (exclu) et jusqu'à `until` (inclus), suppressions comprises. */
export async function changesSince(db: D1Database, since: number, until: number): Promise<Pick<SyncResponse, "exercises" | "routines" | "workouts">> {
  const [ex, ro, wo, sets] = await db.batch([
    db.prepare("SELECT * FROM exercise WHERE server_ts > ?1 AND server_ts <= ?2").bind(since, until),
    db.prepare("SELECT * FROM routine WHERE server_ts > ?1 AND server_ts <= ?2").bind(since, until),
    db.prepare("SELECT * FROM workout WHERE server_ts > ?1 AND server_ts <= ?2 ORDER BY start_ts").bind(since, until),
    db.prepare(
      "SELECT s.* FROM workout_set s JOIN workout w ON w.id = s.workout_id WHERE w.server_ts > ?1 AND w.server_ts <= ?2 ORDER BY s.workout_id, s.idx",
    ).bind(since, until),
  ]);
  const setsBy = new Map<string, WorkoutSet[]>();
  for (const s of sets!.results as unknown as (WorkoutSet & { workout_id: string })[]) {
    const list = setsBy.get(s.workout_id) ?? [];
    list.push({ exercise_id: s.exercise_id, kind: s.kind, weight_kg: s.weight_kg, reps: s.reps, rpe: s.rpe, superset: s.superset ?? null });
    setsBy.set(s.workout_id, list);
  }
  type Row = Record<string, unknown>;
  return {
    exercises: (ex!.results as Row[]).map((r) => ({
      id: r.id as string, name: r.name as string, muscle: r.muscle as string, equipment: r.equipment as string,
      notes: (r.notes as string | null) ?? "", updated_at: r.updated_at as number, deleted: r.deleted === 1,
    })),
    routines: (ro!.results as Row[]).map((r) => ({
      id: r.id as string, name: r.name as string, items: JSON.parse(r.items_json as string) as Routine["items"],
      updated_at: r.updated_at as number, deleted: r.deleted === 1,
    })),
    workouts: (wo!.results as Row[]).map((r) => ({
      id: r.id as string, name: r.name as string, start_ts: r.start_ts as number, end_ts: r.end_ts as number | null,
      notes: r.notes as string, sets: setsBy.get(r.id as string) ?? [], updated_at: r.updated_at as number, deleted: r.deleted === 1,
    })),
  };
}

// ---- Lecture pour les outils MCP ----

export interface SetRow {
  workout_id: string;
  workout_name: string;
  start_ts: number;
  end_ts: number | null;
  idx: number;
  exercise_id: string;
  exercise: string;
  muscle: string;
  kind: string;
  weight_kg: number | null;
  reps: number | null;
  rpe: number | null;
  notes: string;
}

/** Séries des séances non supprimées commencées dans [fromS, toS[, dans l'ordre chronologique. */
export async function getSets(db: D1Database, fromS: number, toS: number): Promise<SetRow[]> {
  const { results } = await db
    .prepare(
      `SELECT w.id AS workout_id, w.name AS workout_name, w.start_ts, w.end_ts, s.idx, s.exercise_id,
              COALESCE(e.name, '?') AS exercise, COALESCE(e.muscle, 'autre') AS muscle, s.kind, s.weight_kg, s.reps, s.rpe,
              COALESCE(e.notes, '') AS notes
       FROM workout w JOIN workout_set s ON s.workout_id = w.id LEFT JOIN exercise e ON e.id = s.exercise_id
       WHERE w.deleted = 0 AND w.start_ts >= ?1 AND w.start_ts < ?2
       ORDER BY w.start_ts, s.idx`,
    )
    .bind(fromS, toS)
    .all<SetRow>();
  return results;
}

export interface RecentWorkout {
  name: string;
  start_ts: number;
  end_ts: number;
  sets: number;
  volume_kg: number;
}

/** [limit] dernières séances terminées, plus récente d'abord ; séries et volume hors échauffement. */
export async function recentWorkouts(db: D1Database, limit: number): Promise<RecentWorkout[]> {
  const { results } = await db
    .prepare(
      `SELECT w.name, w.start_ts, w.end_ts,
              COUNT(CASE WHEN s.kind <> 'warmup' THEN 1 END) AS sets,
              COALESCE(SUM(CASE WHEN s.kind <> 'warmup' THEN COALESCE(s.weight_kg, 0) * COALESCE(s.reps, 0) END), 0) AS volume_kg
       FROM workout w LEFT JOIN workout_set s ON s.workout_id = w.id
       WHERE w.deleted = 0 AND w.end_ts IS NOT NULL
       GROUP BY w.id ORDER BY w.start_ts DESC LIMIT ?1`,
    )
    .bind(limit)
    .all<RecentWorkout>();
  return results;
}
