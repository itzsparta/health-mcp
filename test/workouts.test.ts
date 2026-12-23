import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { appHealth } from "../src/routes";
import { applySync, syncSchema } from "../src/store/workouts";
import { e1rm, equivalentLoad, strengthProgress, workoutsReport } from "../src/tools/workouts";

const TODAY = "2026-11-17";
const ts = (iso: string) => Date.parse(iso) / 1000;

const bench = { id: "ex-bench", name: "Développé couché", muscle: "pectoraux", equipment: "barre", updated_at: 1 };
const squat = { id: "ex-squat", name: "Squat", muscle: "quadriceps", equipment: "barre", updated_at: 1 };

const workout = (id: string, startIso: string, benchKg: number, updated_at = 1) => ({
  id, name: "Push", start_ts: ts(startIso), end_ts: ts(startIso) + 3600, updated_at,
  sets: [
    { exercise_id: "ex-bench", kind: "warmup", weight_kg: 40, reps: 10 },
    { exercise_id: "ex-bench", weight_kg: benchKg, reps: 5 },
    { exercise_id: "ex-bench", weight_kg: benchKg, reps: 5 },
    { exercise_id: "ex-squat", weight_kg: 100, reps: 8 },
  ],
});

const sync = (body: unknown, now = 1000) => applySync(env.DB, syncSchema.parse(body), now);

describe("applySync", () => {
  it("écrit puis renvoie les changements depuis le curseur, séries comprises", async () => {
    const res = await sync({ exercises: [bench, squat], workouts: [workout("w1", "2026-11-10T17:00:00Z", 80)] });
    expect(res.applied).toEqual({ exercises: 2, routines: 0, workouts: 1 });
    expect(res.cursor).toBe(1000);
    expect(res.workouts[0]!.sets).toHaveLength(4);
    expect(res.workouts[0]!.sets[0]).toMatchObject({ kind: "warmup", weight_kg: 40, reps: 10 });
    // Pull suivant sans rien de neuf : vide.
    const again = await sync({ since: 1000 }, 2000);
    expect(again.workouts).toEqual([]);
    expect(again.exercises).toEqual([]);
  });

  it("dernière écriture gagne : une version plus ancienne est ignorée", async () => {
    await sync({ exercises: [bench], workouts: [workout("w1", "2026-11-10T17:00:00Z", 80, 5)] });
    const res = await sync({ workouts: [workout("w1", "2026-11-10T17:00:00Z", 60, 3)] }, 2000);
    expect(res.applied.workouts).toBe(0);
    const all = await sync({ since: 0 }, 3000);
    expect(all.workouts[0]!.sets[1]!.weight_kg).toBe(80);
  });

  it("suppression logique : propagée et séries retirées", async () => {
    await sync({ exercises: [bench, squat], workouts: [workout("w1", "2026-11-10T17:00:00Z", 80, 1)] });
    await sync({ workouts: [{ ...workout("w1", "2026-11-10T17:00:00Z", 80, 2), deleted: true }] }, 2000);
    const pulled = await sync({ since: 1000 }, 3000);
    expect(pulled.workouts[0]).toMatchObject({ id: "w1", deleted: true, sets: [] });
    expect(await workoutsReport(env.DB, TODAY, 28)).toContain("Aucune séance");
  });

  it("supersets : conservés sur les séries et les routines", async () => {
    const w = workout("w1", "2026-11-10T17:00:00Z", 80);
    w.sets = w.sets.map((s) => ({ ...s, superset: 0 }));
    const res = await sync({
      exercises: [bench, squat],
      workouts: [w],
      routines: [{ id: "r1", name: "Push", items: [{ exercise_id: "ex-bench", sets: 3, superset: 0 }, { exercise_id: "ex-squat", sets: 3 }], updated_at: 1 }],
    });
    expect(res.workouts[0]!.sets.map((s) => s.superset)).toEqual([0, 0, 0, 0]);
    expect(res.routines[0]!.items).toEqual([{ exercise_id: "ex-bench", sets: 3, superset: 0 }, { exercise_id: "ex-squat", sets: 3 }]);
    // Ancienne app, sans le champ : null.
    const old = await sync({ workouts: [workout("w2", "2026-11-11T17:00:00Z", 80)] }, 2000);
    expect(old.workouts.find((x) => x.id === "w2")!.sets[0]!.superset).toBeNull();
  });

  it("routines : items sérialisés", async () => {
    const res = await sync({ routines: [{ id: "r1", name: "Push", items: [{ exercise_id: "ex-bench", sets: 3 }], updated_at: 1 }] });
    expect(res.routines[0]!.items).toEqual([{ exercise_id: "ex-bench", sets: 3 }]);
  });
});

describe("/api/v1", () => {
  const post = (body: unknown, auth = "Bearer test-app") =>
    SELF.fetch("https://x/api/v1/sync", { method: "POST", headers: { Authorization: auth }, body: JSON.stringify(body) });

  it("jeton absent, faux, ou mot de passe MCP → 401", async () => {
    expect((await SELF.fetch("https://x/api/v1/ping")).status).toBe(401);
    expect((await post({}, "Bearer faux")).status).toBe(401);
    expect((await post({}, "Bearer test-pass")).status).toBe(401);
  });
  it("ping avec jeton → 200", async () => {
    const res = await SELF.fetch("https://x/api/v1/ping", { headers: { Authorization: "Bearer test-app" } });
    expect(res.status).toBe(200);
  });
  it("corps invalide → 400", async () => {
    expect((await post({ workouts: [{ id: "a b", start_ts: 1, updated_at: 1 }] })).status).toBe(400);
    const bad = await SELF.fetch("https://x/api/v1/sync", { method: "POST", headers: { Authorization: "Bearer test-app" }, body: "{" });
    expect(bad.status).toBe(400);
  });
  it("health : séries santé sur la fenêtre demandée, jeton requis", async () => {
    expect((await SELF.fetch("https://x/api/v1/health")).status).toBe(401);
    expect((await SELF.fetch("https://x/api/v1/health?days=x", { headers: { Authorization: "Bearer test-app" } })).status).toBe(200);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO daily_metric (day, metric, value, source) VALUES ('2026-11-15', 'weight_kg', 78.4, 'withings')"),
      env.DB.prepare("INSERT INTO daily_metric (day, metric, value, source) VALUES ('2026-10-01', 'weight_kg', 70, 'withings')"),
      env.DB.prepare("INSERT INTO daily_metric (day, metric, value, source) VALUES ('2026-11-15', 'stress_avg', 30, 'garmin')"),
    ]);
    const body = await appHealth(env.DB, TODAY, 30);
    expect(body.from).toBe("2026-10-19");
    expect(body.series.weight_kg).toEqual([{ day: "2026-11-15", value: 78.4 }]);
    expect(body.series.gym_visits).toEqual([]);
    expect((body.series as Record<string, unknown>).stress_avg).toBeUndefined();
    expect((await appHealth(env.DB, TODAY, 1)).from).toBe("2026-11-11"); // 7 jours minimum
  });
  it("recent : séances terminées, plus récente d'abord, sans échauffement ni supprimées", async () => {
    expect((await SELF.fetch("https://x/api/v1/recent")).status).toBe(401);
    await sync({ exercises: [bench, squat], workouts: [
      workout("w1", "2026-11-10T17:00:00Z", 80),
      workout("w2", "2026-11-12T17:00:00Z", 85),
      { ...workout("w3", "2026-11-13T17:00:00Z", 90), end_ts: null },
      { ...workout("w4", "2026-11-14T17:00:00Z", 90), deleted: true },
    ] });
    const res = await SELF.fetch("https://x/api/v1/recent", { headers: { Authorization: "Bearer test-app" } });
    const { workouts } = (await res.json()) as { workouts: { start_ts: number; sets: number; volume_kg: number }[] };
    expect(workouts.map((w) => w.start_ts)).toEqual([ts("2026-11-12T17:00:00Z"), ts("2026-11-10T17:00:00Z")]);
    expect(workouts[0]).toMatchObject({ name: "Push", sets: 3, volume_kg: 85 * 10 + 800 });
    // Jeton du widget : lecture de /recent seulement.
    const widget = { Authorization: "Bearer test-widget" };
    expect((await SELF.fetch("https://x/api/v1/recent", { headers: widget })).status).toBe(200);
    expect((await SELF.fetch("https://x/api/v1/ping", { headers: widget })).status).toBe(401);
    expect((await post({}, "Bearer test-widget")).status).toBe(401);
  });
  it("sync valide → 200", async () => {
    const res = await post({ exercises: [bench] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { applied: { exercises: number } }).applied.exercises).toBe(1);
  });
});

describe("outils MCP", () => {
  it("e1rm : Epley, borné à 10 reps", () => {
    expect(e1rm(100, 1)).toBe(100);
    expect(e1rm(100, 5)).toBeCloseTo(116.67, 1);
    expect(e1rm(100, 10)).toBeCloseTo(133.33, 1);
    expect(e1rm(100, 11)).toBeNull();
  });

  it("workouts : séances, séries de travail par muscle hors échauffement, détail du jour", async () => {
    await sync({ exercises: [bench, squat], workouts: [workout("w1", "2026-11-10T17:00:00Z", 80), workout("w2", "2026-11-14T17:00:00Z", 82.5)] });
    const out = await workoutsReport(env.DB, TODAY, 28);
    expect(out).toContain("2 séances, 6 séries de travail");
    expect(out).toContain("| pectoraux | 4 |");
    expect(out).toContain("2026-11-14 18:00"); // 17:00Z = 18:00 Paris
    const detail = await workoutsReport(env.DB, TODAY, 28, "2026-11-14");
    expect(detail).toContain("- Développé couché : é:40.0×10, 82.5×5, 82.5×5");
  });

  it("note d'exercice synchronisée et RIR affiché dans le détail", async () => {
    const w = workout("w1", "2026-11-14T17:00:00Z", 80);
    const sets: Record<string, unknown>[] = [...w.sets];
    sets[1] = { ...sets[1], rpe: 8 };
    const res = await sync({ exercises: [{ ...bench, notes: "banc cran 3" }, squat], workouts: [{ ...w, sets }] });
    expect(res.exercises.find((e) => e.id === "ex-bench")!.notes).toBe("banc cran 3");
    expect(res.exercises.find((e) => e.id === "ex-squat")!.notes).toBe("");
    const detail = await workoutsReport(env.DB, TODAY, 28, "2026-11-14");
    expect(detail).toContain("- Développé couché : é:40.0×10, 80.0×5 R2, 80.0×5 (note : banc cran 3)");
  });

  it("strength_progress : vue d'ensemble et détail d'un exercice", async () => {
    await sync({ exercises: [bench, squat], workouts: [workout("w1", "2026-06-01T17:00:00Z", 80), workout("w2", "2026-11-14T17:00:00Z", 90)] });
    const out = await strengthProgress(env.DB, TODAY, 180);
    expect(out).toContain("| Développé couché | 2 | 90.0 kg | 105.0 kg | +12.5 % (1RM) |");
    const detail = await strengthProgress(env.DB, TODAY, 180, "couché");
    expect(detail).toContain("| 2026-11-14 | 90.0 kg × 5 | 105.0 kg | 2 | 900 kg |");
    expect(await strengthProgress(env.DB, TODAY, 180, "curl")).toContain("Aucun exercice ne contient");
  });

  it("strength_progress : tendance par moitiés de séances, même si tout tombe après le milieu de la période", async () => {
    const curl = { id: "ex-curl", name: "Curl", muscle: "biceps", equipment: "haltères", updated_at: 1 };
    const w = (id: string, iso: string, benchKg: number, curlKg: number) => ({
      id, name: "Push", start_ts: ts(iso), end_ts: ts(iso) + 3600, updated_at: 1,
      sets: [
        { exercise_id: "ex-bench", weight_kg: benchKg, reps: 5 },
        { exercise_id: "ex-curl", weight_kg: curlKg - 2, reps: 15 },
        { exercise_id: "ex-curl", weight_kg: curlKg, reps: 12 },
      ],
    });
    // Toutes les séances dans les 10 derniers jours d'une fenêtre de 90 j : l'ancien découpage calendaire donnait n/d.
    await sync({ exercises: [bench, curl], workouts: [w("a", "2026-11-08T17:00:00Z", 80, 10), w("b", "2026-11-10T17:00:00Z", 80, 10), w("c", "2026-11-13T17:00:00Z", 90, 12), w("d", "2026-11-15T17:00:00Z", 90, 12)] });
    const out = await strengthProgress(env.DB, TODAY, 90);
    expect(out).toContain("| Développé couché | 4 | 90.0 kg | 105.0 kg | +12.5 % (1RM) |");
    // Curl à 12-15 reps : pas de 1RM, tendance de repli sur la charge max par séance.
    expect(out).toContain("| Curl | 4 | 12.0 kg | n/d | +20.0 % (charge éq. 12 reps) |");
    // Meilleure série sans 1RM : la plus lourde, pas la première.
    expect(await strengthProgress(env.DB, TODAY, 90, "curl")).toContain("| 2026-11-15 | 12.0 kg × 12 | n/d |");
  });

  it("strength_progress : 1RM manquant sur une partie des séances, tendance sur la charge de toutes les séances", async () => {
    const add = { id: "ex-add", name: "Adducteurs", muscle: "adducteurs", equipment: "machine", updated_at: 1 };
    const w = (id: string, iso: string, kg: number, reps: number) => ({
      id, name: "Legs", start_ts: ts(iso), end_ts: ts(iso) + 3600, updated_at: 1,
      sets: [{ exercise_id: "ex-add", weight_kg: kg, reps }],
    });
    // 66 × 10, 32 × 8, puis 66 × 12 et 73 × 11 (sans 1RM). Comparer les seuls 1RM donnait -53.9 %.
    await sync({ exercises: [add], workouts: [w("a", "2026-11-08T17:00:00Z", 66, 10), w("b", "2026-11-10T17:00:00Z", 32, 8), w("c", "2026-11-13T17:00:00Z", 66, 12), w("d", "2026-11-15T17:00:00Z", 73, 11)] });
    expect(await strengthProgress(env.DB, TODAY, 90)).toContain("| Adducteurs | 4 | 73.0 kg | 88.0 kg | +49.4 % (charge éq. 11 reps) |");
  });

  it("strength_progress : charge équivalente, des reps gagnées à charge égale sont un progrès", async () => {
    const lat = { id: "ex-lat", name: "Élévations", muscle: "épaules", equipment: "haltères", updated_at: 1 };
    const w = (id: string, iso: string, kg: number, reps: number) => ({
      id, name: "Push", start_ts: ts(iso), end_ts: ts(iso) + 3600, updated_at: 1,
      sets: [{ exercise_id: "ex-lat", weight_kg: kg, reps }],
    });
    // 10 × 12 ×2 puis 10 × 15 ×2 : la charge seule donnait +0 % ; ramené à 12 reps, 10 → 10,7 kg.
    await sync({ exercises: [lat], workouts: [w("a", "2026-11-08T17:00:00Z", 10, 12), w("b", "2026-11-10T17:00:00Z", 10, 12), w("c", "2026-11-13T17:00:00Z", 10, 15), w("d", "2026-11-15T17:00:00Z", 10, 15)] });
    expect(await strengthProgress(env.DB, TODAY, 90)).toContain("| Élévations | 4 | 10.0 kg | n/d | +7.0 % (charge éq. 12 reps) |");
    expect(equivalentLoad(10, 15, 12)).toBe(10.7);
  });
});
