-- Carnet de musculation (app Muscu). Les identifiants sont des UUID créés par l'app (hors ligne d'abord).
-- updated_at = horodatage client en ms (dernière écriture gagne) ; server_ts = horodatage serveur en ms (curseur de synchro).
-- deleted = 1 : suppression logique, propagée aux autres appareils.
CREATE TABLE exercise (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  muscle     TEXT NOT NULL DEFAULT 'autre',
  equipment  TEXT NOT NULL DEFAULT 'autre',
  updated_at INTEGER NOT NULL,
  server_ts  INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_exercise_server_ts ON exercise (server_ts);

CREATE TABLE routine (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  items_json TEXT NOT NULL, -- [{"exercise_id":"…","sets":3}]
  updated_at INTEGER NOT NULL,
  server_ts  INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_routine_server_ts ON routine (server_ts);

CREATE TABLE workout (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  start_ts   INTEGER NOT NULL, -- epoch s
  end_ts     INTEGER,
  notes      TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  server_ts  INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_workout_start ON workout (start_ts);
CREATE INDEX idx_workout_server_ts ON workout (server_ts);

-- Séries d'une séance, remplacées en bloc à chaque écriture de la séance.
CREATE TABLE workout_set (
  workout_id  TEXT NOT NULL,
  idx         INTEGER NOT NULL,
  exercise_id TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'normal', -- normal | warmup | drop | failure
  weight_kg   REAL,
  reps        INTEGER,
  rpe         REAL,
  PRIMARY KEY (workout_id, idx)
);
CREATE INDEX idx_workout_set_exercise ON workout_set (exercise_id);
