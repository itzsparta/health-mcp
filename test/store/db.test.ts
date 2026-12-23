import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  getActivities, getProfile, getSeries, lastRunAt, logSync, setProfile, statusBySource, upsertDaily, writeResult,
} from "../../src/store/db";
import { emptyResult } from "../../src/sources/types";

describe("db", () => {
  it("upsertDaily est idempotent et met à jour la valeur", async () => {
    await upsertDaily(env.DB, [{ day: "2026-10-08", metric: "rhr", value: 50, source: "garmin" }]);
    await upsertDaily(env.DB, [{ day: "2026-10-08", metric: "rhr", value: 52, source: "garmin" }]);
    const s = await getSeries(env.DB, ["rhr"], "2026-10-01", "2026-10-31");
    expect(s.rhr).toEqual([{ day: "2026-10-08", value: 52 }]);
  });

  it("getSeries groupe par métrique, trie par jour et renvoie [] pour une métrique vide", async () => {
    await upsertDaily(env.DB, [
      { day: "2026-10-09", metric: "steps", value: 9000, source: "garmin" },
      { day: "2026-10-07", metric: "steps", value: 7000, source: "garmin" },
      { day: "2026-10-07", metric: "rhr", value: 49, source: "garmin" },
      { day: "2026-09-01", metric: "steps", value: 1, source: "garmin" },
    ]);
    const s = await getSeries(env.DB, ["steps", "rhr", "vo2max"], "2026-10-01", "2026-10-31");
    expect(s.steps).toEqual([{ day: "2026-10-07", value: 7000 }, { day: "2026-10-09", value: 9000 }]);
    expect(s.rhr).toEqual([{ day: "2026-10-07", value: 49 }]);
    expect(s.vo2max).toEqual([]);
  });

  it("writeResult écrit pesées, activités et brut", async () => {
    const r = emptyResult();
    r.body.push({ ts: 1_760_000_000, weight_kg: 75, fat_pct: 18, fat_kg: 13.5, muscle_kg: 58, water_pct: 55, bone_kg: 3, visceral: 6 });
    r.activities.push({
      id: "a1", start_ts: 1_760_000_000, type: "running", duration_s: 1800, distance_m: 5000, avg_hr: 150,
      max_hr: 170, calories: 400, training_load: 80, aerobic_te: 3, anaerobic_te: 1,
    });
    r.raw.push({ source: "garmin", endpoint: "hrv", day: "2026-10-08", json: "{}" });
    await writeResult(env.DB, r, 1_760_000_100);
    await writeResult(env.DB, r, 1_760_000_200); // idempotent
    const acts = await getActivities(env.DB, 1_759_999_000, 1_760_001_000);
    expect(acts).toHaveLength(1);
    expect(acts[0].training_load).toBe(80);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM body_measure").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("profil : objectifs pré-remplis, set/get", async () => {
    expect((await getProfile(env.DB)).goals).toBe("recompo > sommeil > santé générale > endurance");
    await setProfile(env.DB, "target_fat_pct", "14");
    expect((await getProfile(env.DB)).target_fat_pct).toBe("14");
  });

  it("statusBySource et lastRunAt", async () => {
    expect(await lastRunAt(env.DB)).toBeNull();
    await logSync(env.DB, [
      { run_at: 100, source: "garmin", day: "2026-10-07", status: "ok", error: null },
      { run_at: 200, source: "garmin", day: "2026-10-08", status: "rate_limited", error: "429" },
      { run_at: 150, source: "withings", day: "2026-10-08", status: "no_data", error: null },
    ]);
    expect(await lastRunAt(env.DB)).toBe(200);
    const st = await statusBySource(env.DB);
    expect(st.find((x) => x.source === "garmin")).toEqual({
      source: "garmin", lastRunAt: 200, lastStatus: "rate_limited", lastError: "429", lastOkDay: "2026-10-07",
    });
    expect(st.find((x) => x.source === "withings")?.lastOkDay).toBeNull();
  });
});
