import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { dailyBriefing } from "../../src/tools/briefing";
import { logSync, upsertDaily } from "../../src/store/db";
import { addDays } from "../../src/time";

const DAY = "2026-10-09";

describe("dailyBriefing", () => {
  it("journée partielle : sommeil absent → n/d avec raison, le reste s'affiche", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => addDays(DAY, i - 30)).flatMap((day) => [
      { day, metric: "rhr" as const, value: 50, source: "garmin" as const },
      { day, metric: "steps" as const, value: 8000, source: "garmin" as const },
    ]);
    rows.push({ day: addDays(DAY, -1), metric: "steps", value: 12000, source: "garmin" });
    await upsertDaily(env.DB, rows);
    const out = await dailyBriefing(env.DB, DAY);
    expect(out).toContain(`n/d (pas de donnée le ${DAY})`);
    expect(out).toMatch(/\| Pas \| 12000 \| 8000 \| \+50 % \|/);
    expect(out).toContain("aucune pesée depuis 7 j");
    expect(out).toContain("## Signaux");
    expect(out).toContain("## Fraîcheur");
  });

  it("pesée sans impédance la veille : masse grasse et muscle repris de la dernière mesure sur 7 j, datés", async () => {
    const body = (day: string, w: number, fat: number | null, muscle: number | null) => [
      { day, metric: "weight_kg" as const, value: w, source: "withings" as const },
      ...(fat === null ? [] : [{ day, metric: "fat_pct" as const, value: fat, source: "withings" as const }]),
      ...(muscle === null ? [] : [{ day, metric: "muscle_mass_kg" as const, value: muscle, source: "withings" as const }]),
    ];
    const rows = Array.from({ length: 30 }, (_, i) => addDays(DAY, i - 33)).flatMap((d, i) => body(d, 78, 17 + (i % 2) * 0.2, 61.6));
    rows.push(...body(addDays(DAY, -3), 78.7, 17.9, 61.5), ...body(addDays(DAY, -1), 79.2, null, null));
    await upsertDaily(env.DB, rows);
    const out = await dailyBriefing(env.DB, DAY);
    expect(out).toMatch(/\| Poids \| 79\.2 kg \|/);
    expect(out).toContain(`| Masse grasse | 17.9 % (${addDays(DAY, -3)}) |`);
    expect(out).toContain(`| Masse musculaire | 61.5 kg (${addDays(DAY, -3)}) |`);
  });

  it("nuit pas encore enregistrée (synchro de 5 h) : la SpO2 partielle du jour n'est ni affichée ni signalée", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => addDays(DAY, i - 30)).flatMap((day, i) => [
      { day, metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
      { day, metric: "spo2_avg" as const, value: i % 7 === 0 || i >= 28 ? 92 : 96 + (i % 2), source: "garmin" as const },
    ]);
    rows.push({ day: DAY, metric: "spo2_avg", value: 90, source: "garmin" });
    await upsertDaily(env.DB, rows);
    const out = await dailyBriefing(env.DB, DAY);
    expect(out).toContain(`| SpO2 moyenne | n/d (pas de donnée le ${DAY})`);
    expect(out).not.toContain("SpO2 nocturne basse");
    expect(out).toContain(`Nuit du ${DAY} absente`);
  });

  it("nuit absente : la synchro de 10 h la rattrape, après elle seulement sync_now", async () => {
    await upsertDaily(env.DB, [{ day: addDays(DAY, -1), metric: "sleep_total_min", value: 420, source: "garmin" }]);
    const run = (iso: string) => logSync(env.DB, [{ run_at: Date.parse(iso) / 1000, source: "garmin", day: DAY, status: "ok", error: null }]);
    await run(`${DAY}T03:00:00Z`); // 5 h à Paris (heure d'été)
    const early = await dailyBriefing(env.DB, DAY);
    expect(early).toContain(`Nuit du ${DAY} absente (pas encore synchronisée : la synchro de 10 h la récupère`);
    expect(early).not.toContain("montre non portée");
    await run(`${DAY}T08:00:00Z`); // 10 h à Paris
    const late = await dailyBriefing(env.DB, DAY);
    expect(late).toContain(`Nuit du ${DAY} absente malgré une synchro après 10 h (montre non portée`);
    expect(late).toContain("relancer sync_now une fois la montre synchronisée");
  });

  it("veille synchronisée avant sa fin (cron pas encore passé ou en échec) : pas présentée comme journée complète", async () => {
    const y = addDays(DAY, -1);
    const rows = Array.from({ length: 30 }, (_, i) => addDays(DAY, i - 31)).flatMap((day, i) => [
      { day, metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
      { day, metric: "rhr" as const, value: 57 + (i % 2), source: "garmin" as const },
      { day, metric: "steps" as const, value: 8000 + (i % 2) * 500, source: "garmin" as const },
    ]);
    rows.push({ day: y, metric: "rhr", value: 61, source: "garmin" }, { day: y, metric: "steps", value: 300, source: "garmin" });
    await upsertDaily(env.DB, rows);
    await logSync(env.DB, [{ run_at: Date.parse(`${y}T03:00:00Z`) / 1000, source: "garmin", day: y, status: "ok", error: null }]);
    const out = await dailyBriefing(env.DB, DAY);
    expect(out).toContain(`| FC repos | n/d (journée du ${y} synchronisée avant sa fin)`);
    expect(out).toContain(`| Pas | n/d (journée du ${y} synchronisée avant sa fin)`);
  });

  it("base vide : aucune exception, baselines insuffisantes", async () => {
    const out = await dailyBriefing(env.DB, DAY);
    expect(out).toContain("insuffisant");
  });
});
