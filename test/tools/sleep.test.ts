import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { sleepRecovery } from "../../src/tools/sleep";
import { logSync, upsertDaily } from "../../src/store/db";
import { addDays } from "../../src/time";

const TODAY = "2026-10-09";

describe("sleepRecovery", () => {
  it("tableau nuit par nuit avec n/d pour une nuit manquante", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => {
      const day = addDays(TODAY, i - 39);
      if (day === "2026-10-07") return [];
      return [
        { day, metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
        { day, metric: "sleep_start_min" as const, value: 690, source: "garmin" as const },
        { day, metric: "hrv_night_avg" as const, value: 60, source: "garmin" as const },
        { day, metric: "rhr" as const, value: 50, source: "garmin" as const },
      ];
    }).flat();
    await upsertDaily(env.DB, rows);
    const out = await sleepRecovery(env.DB, TODAY, 14);
    expect(out).toContain("| 2026-10-09 | 7.0 h");
    expect(out).toContain("23:30");
    expect(out).toMatch(/\| 2026-10-07 \| n\/d/);
    expect(out).toContain("Régularité du coucher : écart-type 0 min");
  });

  it("jour en cours sans nuit enregistrée : FC repos et Body Battery partiels ignorés, tendance FC sans eux", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => addDays(TODAY, i - 40)).flatMap((day) => [
      { day, metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
      { day, metric: "rhr" as const, value: 58, source: "garmin" as const },
      { day, metric: "body_battery_max" as const, value: 80, source: "garmin" as const },
    ]);
    rows.push(
      { day: TODAY, metric: "rhr", value: 64, source: "garmin" },
      { day: TODAY, metric: "body_battery_max", value: 13, source: "garmin" },
    );
    await upsertDaily(env.DB, rows);
    const out = await sleepRecovery(env.DB, TODAY, 14);
    expect(out).toContain(`| ${TODAY} | n/d | n/d | n/d | n/d | n/d | n/d | n/d | n/d |`);
    expect(out).toContain("Tendance FC repos : 0.0 bpm/sem");
  });

  it("veille restée à l'instantané de 5 h (pas de resynchro depuis) : FC repos et Body Battery ignorés", async () => {
    const y = addDays(TODAY, -1);
    const rows = Array.from({ length: 40 }, (_, i) => addDays(TODAY, i - 41)).flatMap((day) => [
      { day, metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
      { day, metric: "rhr" as const, value: 58, source: "garmin" as const },
      { day, metric: "body_battery_max" as const, value: 80, source: "garmin" as const },
    ]);
    rows.push({ day: y, metric: "rhr", value: 64, source: "garmin" }, { day: y, metric: "body_battery_max", value: 13, source: "garmin" });
    await upsertDaily(env.DB, rows);
    await logSync(env.DB, [{ run_at: Date.parse(`${y}T03:00:00Z`) / 1000, source: "garmin", day: y, status: "ok", error: null }]);
    const out = await sleepRecovery(env.DB, TODAY, 14);
    expect(out).toContain(`| ${y} | n/d | n/d | n/d | n/d | n/d | n/d | n/d | n/d |`);
    expect(out).toContain("Tendance FC repos : 0.0 bpm/sem");
  });
});
