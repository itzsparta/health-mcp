import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { trainingLoad } from "../../src/tools/training";
import { writeResult } from "../../src/store/db";
import { emptyResult } from "../../src/sources/types";
import { applySync, syncSchema } from "../../src/store/workouts";
import { addDays } from "../../src/time";

const TODAY = "2026-10-09";
const ts = (day: string) => Date.parse(`${day}T16:00:00Z`) / 1000;

describe("trainingLoad", () => {
  it("liste les activités et calcule l'ACWR", async () => {
    const r = emptyResult();
    for (let i = 0; i < 28; i++) {
      const day = addDays(TODAY, -i);
      r.activities.push({
        id: `a${i}`, start_ts: ts(day), type: "lap_swimming", duration_s: 2700, distance_m: 2000,
        avg_hr: 130, max_hr: 160, calories: 400, training_load: 100, aerobic_te: 3, anaerobic_te: 1,
      });
    }
    await writeResult(env.DB, r, 0);
    const out = await trainingLoad(env.DB, TODAY, 7);
    expect(out).toContain("ACWR : 1.00 (ok)");
    expect(out.match(/lap_swimming/g)?.length).toBe(7);
  });

  it("compte les séances de l'app Muscu, absentes de la charge Garmin", async () => {
    const w = (id: string, day: string) => ({
      id, name: "Push", start_ts: ts(day), end_ts: ts(day) + 3600, updated_at: 1,
      sets: [{ exercise_id: "ex-bench", weight_kg: 80, reps: 5 }],
    });
    await applySync(env.DB, syncSchema.parse({
      exercises: [{ id: "ex-bench", name: "Développé couché", muscle: "pectoraux", equipment: "barre", updated_at: 1 }],
      workouts: [w("w1", TODAY), w("w2", addDays(TODAY, -6)), w("w3", addDays(TODAY, -20)), w("w4", addDays(TODAY, -40))],
    }), 1000);
    const out = await trainingLoad(env.DB, TODAY, 28);
    expect(out).toContain("ACWR : n/d");
    expect(out).toContain("Musculation (app Muscu) : 2 séances sur 7 j, 3 sur 28 j");
  });

  it("aucune activité : ACWR n/d", async () => {
    expect(await trainingLoad(env.DB, TODAY, 28)).toContain("ACWR : n/d");
  });
});
