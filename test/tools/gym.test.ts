import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { logSync, statusBySource, writeResult } from "../../src/store/db";
import { gymDaily, parseGymVisits } from "../../src/sources/basicfit-parse";
import { emptyResult } from "../../src/sources/types";
import { gymVisits } from "../../src/tools/gym";
import { dayRange } from "../../src/time";

const TODAY = "2026-10-15"; // jeudi

async function seed(feed: Record<string, unknown[]>, days: string[]) {
  const visits = parseGymVisits({ activities: feed });
  await writeResult(env.DB, { ...emptyResult(), activities: visits, daily: gymDaily(visits, days) }, 1);
}

describe("gymVisits", () => {
  it("compte par semaine (lundi → dimanche) et liste les séances récentes en heure de Paris", async () => {
    await seed({
      "2026-10-05": [{ type: "GYM_VISIT", startTime: "2026-10-05T16:00:00Z" }],
      "2026-10-12": [{ type: "GYM_VISIT", startTime: "2026-10-12T16:00:00Z" }],
      "2026-10-15": [{ type: "GYM_VISIT", startTime: "2026-10-15T16:30:00Z" }],
    }, dayRange("2026-09-14", "2026-10-14"));
    const out = await gymVisits(env.DB, TODAY, 28);
    expect(out).toContain("# Salle de sport");
    expect(out).toContain("| 2026-10-12 | 2 |");
    expect(out).toContain("| 2026-10-05 | 1 |");
    expect(out).toContain("2026-10-15 18:30"); // 16:30Z = 18:30 Paris
    expect(out).toContain("3 séances sur 28 j");
  });

  it("aucune séance → message explicite", async () => {
    await seed({}, dayRange("2026-09-14", "2026-10-14"));
    expect(await gymVisits(env.DB, TODAY, 28)).toContain("Aucune séance en salle");
  });

  it("aucune donnée Basic-Fit → nombre inconnu, pas « aucune séance »", async () => {
    const out = await gymVisits(env.DB, TODAY, 28);
    expect(out).toContain("Aucune donnée Basic-Fit");
    expect(out).not.toContain("Aucune séance en salle");
  });

  it("première semaine comptée en entier, même commencée avant la fenêtre", async () => {
    // Fenêtre de 28 j : du vendredi 2026-09-18 au 2026-10-15, semaine du lundi 2026-09-14.
    await seed({
      "2026-09-15": [{ type: "GYM_VISIT", startTime: "2026-09-15T16:00:00Z" }],
      "2026-09-19": [{ type: "GYM_VISIT", startTime: "2026-09-19T16:00:00Z" }],
    }, dayRange("2026-09-14", "2026-10-14"));
    const out = await gymVisits(env.DB, TODAY, 28);
    expect(out).toContain("| 2026-09-14 | 2 |");
    expect(out).toContain("1 séances sur 28 j");
  });

  it("envoi Basic-Fit arrêté : semaines sans données en n/d, jour de l'envoi non compté comme couvert", async () => {
    await seed({ "2026-09-29": [{ type: "GYM_VISIT", startTime: "2026-09-29T16:00:00Z" }] }, dayRange("2026-09-14", "2026-10-01"));
    await logSync(env.DB, dayRange("2026-09-14", "2026-10-01").map((day) => ({
      run_at: Date.parse("2026-10-01T06:00:00Z") / 1000, source: "basicfit" as const, day, status: "ok", error: null,
    })));
    const out = await gymVisits(env.DB, TODAY, 28);
    expect(out).toContain("| 2026-10-05 | n/d |");
    expect(out).toContain("| 2026-10-12 | n/d |");
    expect(out).toContain("| 2026-09-28 | 1 (4 j sans données) |");
    expect(out).toContain("pas de données après le 2026-09-30 (dernier envoi le 2026-10-01)");
  });
});

describe("gymVisits, envoi à jour", () => {
  it("envoi Basic-Fit de la veille : pas d'alerte de données périmées", async () => {
    await seed({ "2026-10-13": [{ type: "GYM_VISIT", startTime: "2026-10-13T16:00:00Z" }] }, dayRange("2026-09-14", "2026-10-14"));
    await logSync(env.DB, [{ run_at: Date.parse("2026-10-14T06:00:00Z") / 1000, source: "basicfit", day: "2026-10-14", status: "ok", error: null }]);
    const out = await gymVisits(env.DB, TODAY, 28);
    expect(out).not.toContain("⚠ Basic-Fit");
    expect(out).toContain("| 2026-10-12 | 1 (1 j sans données) |");
  });
});

describe("statusBySource", () => {
  it("inclut basicfit", async () => {
    const st = await statusBySource(env.DB);
    expect(st.map((x) => x.source)).toEqual(["garmin", "withings", "basicfit"]);
  });
});
