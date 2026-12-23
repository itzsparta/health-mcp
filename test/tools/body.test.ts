import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { bodyComposition } from "../../src/tools/body";
import { setProfile, upsertDaily } from "../../src/store/db";
import { addDays } from "../../src/time";

const TODAY = "2026-10-09";

describe("bodyComposition", () => {
  it("donne tendances, verdict recompo et écart à la cible", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => {
      const day = addDays(TODAY, i - 39);
      return [
        { day, metric: "weight_kg" as const, value: 76 - i * 0.03, source: "withings" as const },
        { day, metric: "fat_mass_kg" as const, value: 14 - i * 0.05, source: "withings" as const },
        { day, metric: "muscle_mass_kg" as const, value: 57 + i * 0.01, source: "withings" as const },
        { day, metric: "fat_pct" as const, value: 18.4 - i * 0.06, source: "withings" as const },
      ];
    }).flat();
    await upsertDaily(env.DB, rows);
    await setProfile(env.DB, "target_fat_pct", "14");
    const out = await bodyComposition(env.DB, TODAY, 90);
    expect(out).toContain("Verdict recompo : **recompo**");
    expect(out).toContain("Cible masse grasse : 14");
    expect(out).toMatch(/Masse grasse \(kg\).*-0\.\d+ kg\/sem/);
  });

  it("le verdict ne dépend pas de la période affichée", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => {
      const day = addDays(TODAY, i - 59);
      return [
        { day, metric: "fat_mass_kg" as const, value: 14 - i * 0.05, source: "withings" as const },
        { day, metric: "muscle_mass_kg" as const, value: 57 + i * 0.01, source: "withings" as const },
      ];
    }).flat();
    await upsertDaily(env.DB, rows);
    const verdict = (out: string) => out.match(/Verdict recompo : \*\*(\w+)\*\*/)?.[1];
    expect(verdict(await bodyComposition(env.DB, TODAY, 14))).toBe(verdict(await bodyComposition(env.DB, TODAY, 90)));
    expect((await bodyComposition(env.DB, TODAY, 14)).match(/Pente 28 j[\s\S]*?Masse grasse \(kg\).*?(-?\d+\.\d+) kg\/sem/)?.[1])
      .toBe((await bodyComposition(env.DB, TODAY, 90)).match(/Pente 28 j[\s\S]*?Masse grasse \(kg\).*?(-?\d+\.\d+) kg\/sem/)?.[1]);
  });

  it("sans pesée : verdict insuffisant, pas d'exception", async () => {
    const out = await bodyComposition(env.DB, TODAY, 90);
    expect(out).toContain("**insuffisant**");
    expect(out).toContain("n/d");
  });
});
