import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { healthFlagsReport } from "../../src/tools/flags";
import { metricSeries } from "../../src/tools/series";
import { profileReport, updateProfile } from "../../src/tools/profile";
import { dataStatus, syncNow } from "../../src/tools/status";
import { logSync, upsertDaily } from "../../src/store/db";
import { emptyResult, type SourceClient } from "../../src/sources/types";
import { addDays } from "../../src/time";

const TODAY = "2026-10-09";
const NOW = Date.parse("2026-10-09T10:00:00Z");

describe("metricSeries", () => {
  it("refuse une métrique inconnue en listant les disponibles", async () => {
    const out = await metricSeries(env.DB, ["rhr", "pouls"], "2026-10-01", TODAY, "day");
    expect(out).toContain("Métriques inconnues : pouls");
    expect(out).toContain("sleep_total_min");
  });
  it("refuse une plage inversée ou trop longue", async () => {
    expect(await metricSeries(env.DB, ["rhr"], TODAY, "2026-10-01", "day")).toContain("Plage invalide");
    expect(await metricSeries(env.DB, ["rhr"], "2024-01-01", TODAY, "day")).toContain("Plage invalide");
  });
  it("agrège par semaine", async () => {
    await upsertDaily(env.DB, [
      { day: "2026-10-05", metric: "rhr", value: 50, source: "garmin" },
      { day: "2026-10-06", metric: "rhr", value: 52, source: "garmin" },
    ]);
    const out = await metricSeries(env.DB, ["rhr"], "2026-10-01", TODAY, "week");
    expect(out).toContain("| 2026-10-05 | 51.0 |");
  });
});

describe("profil", () => {
  it("refuse une clé non autorisée et une valeur numérique invalide", async () => {
    expect(await updateProfile(env.DB, "password", "x")).toContain("Clé refusée");
    expect(await updateProfile(env.DB, "target_fat_pct", "beaucoup")).toContain("nombre");
    expect(await updateProfile(env.DB, "target_fat_pct", "14")).toContain("target_fat_pct = 14");
    expect(await profileReport(env.DB)).toContain("target_fat_pct : 14");
  });
});

describe("healthFlagsReport", () => {
  it("liste les signaux actifs", async () => {
    await upsertDaily(env.DB, Array.from({ length: 7 }, (_, i) => ({
      day: addDays(TODAY, -i), metric: "spo2_avg" as const, value: 90, source: "garmin" as const,
    })));
    const out = await healthFlagsReport(env.DB, TODAY, 30);
    expect(out).toContain("SpO2 nocturne basse répétée");
  });

  it("la SpO2 partielle d'une nuit pas encore enregistrée ne compte pas comme une nuit basse", async () => {
    await upsertDaily(env.DB, [
      ...[1, 2].flatMap((i) => [
        { day: addDays(TODAY, -i), metric: "spo2_avg" as const, value: 91, source: "garmin" as const },
        { day: addDays(TODAY, -i), metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
      ]),
      { day: TODAY, metric: "spo2_avg", value: 89, source: "garmin" },
    ]);
    const out = await healthFlagsReport(env.DB, TODAY, 30);
    expect(out).not.toContain("SpO2 nocturne basse répétée");
  });
});

describe("healthFlagsReport, instantané de la veille", () => {
  it("la SpO2 de l'instantané de 5 h de la veille, jamais resynchronisé, ne compte pas", async () => {
    const y = addDays(TODAY, -1);
    await upsertDaily(env.DB, [
      ...[2, 3].flatMap((i) => [
        { day: addDays(TODAY, -i), metric: "spo2_avg" as const, value: 91, source: "garmin" as const },
        { day: addDays(TODAY, -i), metric: "sleep_total_min" as const, value: 420, source: "garmin" as const },
      ]),
      { day: y, metric: "spo2_avg", value: 89, source: "garmin" },
    ]);
    await logSync(env.DB, [{ run_at: Date.parse(`${y}T03:00:00Z`) / 1000, source: "garmin", day: y, status: "ok", error: null }]);
    expect(await healthFlagsReport(env.DB, TODAY, 30)).not.toContain("SpO2 nocturne basse répétée");
  });
});

describe("statut et synchro manuelle", () => {
  it("dataStatus signale auth_expired avec la consigne", async () => {
    await logSync(env.DB, [{ run_at: NOW / 1000, source: "garmin", day: TODAY, status: "auth_expired", error: "relancer scripts/garmin_login.py" }]);
    const out = await dataStatus(env.DB, TODAY);
    expect(out).toContain("auth_expired");
    expect(out).toContain("garmin_login.py");
  });

  it("dataStatus signale une source qui n'a plus synchronisé depuis plusieurs jours", async () => {
    await logSync(env.DB, [
      { run_at: NOW / 1000, source: "garmin", day: TODAY, status: "ok", error: null },
      { run_at: Date.parse("2026-09-27T06:00:00Z") / 1000, source: "basicfit", day: "2026-09-27", status: "ok", error: null },
    ]);
    const out = await dataStatus(env.DB, TODAY);
    expect(out).toContain("basicfit : dernière synchro 2026-09-27T06:00:00Z (ok), ⚠ il y a 12 j ;");
    expect(out).toMatch(/garmin : dernière synchro \S+ \(ok\) ;/);
  });

  it("syncNow respecte le cooldown de 15 min et plafonne à 5 jours", async () => {
    let asked: string[] = [];
    const src: SourceClient = { name: "garmin", fetchDays: async (d) => { asked = d; return emptyResult(); } };
    expect(await syncNow(env.DB, [src], TODAY, 30, NOW)).toContain("Synchro terminée");
    expect(asked).toHaveLength(5);
    expect(await syncNow(env.DB, [src], TODAY, 1, NOW + 60_000)).toContain("Synchro refusée");
    expect(await syncNow(env.DB, [src], TODAY, 1, NOW + 16 * 60_000)).toContain("Synchro terminée");
  });
});
