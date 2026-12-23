-- Tous les timestamps sont en epoch secondes. day = date civile Europe/Paris (YYYY-MM-DD).
CREATE TABLE daily_metric (
  day    TEXT NOT NULL,
  metric TEXT NOT NULL,
  value  REAL NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (day, metric)
);

CREATE TABLE body_measure (
  ts        INTEGER PRIMARY KEY,
  weight_kg REAL,
  fat_pct   REAL,
  fat_kg    REAL,
  muscle_kg REAL,
  water_pct REAL,
  bone_kg   REAL,
  visceral  REAL
);

CREATE TABLE activity (
  id            TEXT PRIMARY KEY,
  start_ts      INTEGER NOT NULL,
  type          TEXT NOT NULL,
  duration_s    INTEGER,
  distance_m    REAL,
  avg_hr        INTEGER,
  max_hr        INTEGER,
  calories      INTEGER,
  training_load REAL,
  aerobic_te    REAL,
  anaerobic_te  REAL
);
CREATE INDEX idx_activity_start ON activity (start_ts);

CREATE TABLE raw_payload (
  source     TEXT NOT NULL,
  endpoint   TEXT NOT NULL,
  day        TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  json       TEXT NOT NULL,
  PRIMARY KEY (source, endpoint, day)
);

CREATE TABLE profile (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO profile (key, value) VALUES ('goals', 'recompo > sommeil > santé générale > endurance');

CREATE TABLE sync_log (
  run_at INTEGER NOT NULL,
  source TEXT NOT NULL,
  day    TEXT NOT NULL,
  status TEXT NOT NULL,
  error  TEXT
);
CREATE INDEX idx_sync_log_source ON sync_log (source, run_at);
