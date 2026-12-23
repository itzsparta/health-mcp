import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ingestBasicFit } from "../src/ingest";
import { getActivities, getSeries, statusBySource } from "../src/store/db";

const FEED = {
  total: 3,
  activities: {
    "2026-10-12": [{ type: "GYM_VISIT", status: "COMPLETED", startTime: "2026-10-12T19:32:51.467", clubName: "Amiens" }],
    "2026-10-13": [{ type: "GYM_VISIT", status: "COMPLETED", startTime: "2026-10-13T20:08:09.453" }],
    "2026-09-01": [{ type: "GYM_VISIT", startTime: "2026-09-01T18:00:00.000" }],
  },
};
// Envoi le 2026-10-15 à 20 h (Paris) : la plage se termine la veille, tous ses jours sont finis.
const NOW = Date.parse("2026-10-15T18:00:00Z") / 1000;

describe("ingestBasicFit", () => {
  it("écrit séances, compteur journalier (0 les jours de repos), brut et journal de synchro", async () => {
    const report = await ingestBasicFit(env.DB, { from: "2026-10-12", to: "2026-10-14", feed: FEED }, NOW);
    expect(report).toEqual({ source: "basicfit", status: "ok", daysWithData: 3, visits: 2 });

    const acts = await getActivities(env.DB, 0, 2_000_000_000);
    expect(acts.map((a) => [a.type, a.start_ts])).toEqual([
      ["gym", Date.parse("2026-10-12T17:32:51.467Z") / 1000], // 19:32 Paris (CEST)
      ["gym", Date.parse("2026-10-13T18:08:09.453Z") / 1000],
    ]);

    const s = await getSeries(env.DB, ["gym_visits"], "2026-10-12", "2026-10-14");
    expect(s.gym_visits).toEqual([
      { day: "2026-10-12", value: 1 }, { day: "2026-10-13", value: 1 }, { day: "2026-10-14", value: 0 },
    ]);

    const raw = await env.DB.prepare("SELECT source, endpoint, day FROM raw_payload").all();
    expect(raw.results).toEqual([{ source: "basicfit", endpoint: "activities", day: "2026-10-14" }]);

    const st = (await statusBySource(env.DB)).find((x) => x.source === "basicfit");
    expect(st).toMatchObject({ lastStatus: "ok", lastOkDay: "2026-10-14", lastRunAt: NOW });
  });

  it("jour de l'envoi encore en cours : pas de 0 ni de journal pour lui, sa séance compte déjà", async () => {
    const today = { ...FEED.activities, "2026-10-15": [{ type: "GYM_VISIT", startTime: "2026-10-15T08:00:00.000" }] };
    const report = await ingestBasicFit(env.DB, { from: "2026-10-13", to: "2026-10-15", feed: { activities: today } }, NOW);
    expect(report).toEqual({ source: "basicfit", status: "ok", daysWithData: 2, visits: 2 });
    expect((await getActivities(env.DB, 0, 2_000_000_000)).map((a) => a.start_ts)).toContain(Date.parse("2026-10-15T06:00:00Z") / 1000);
    const s = await getSeries(env.DB, ["gym_visits"], "2026-10-13", "2026-10-15");
    expect(s.gym_visits).toEqual([{ day: "2026-10-13", value: 1 }, { day: "2026-10-14", value: 0 }, { day: "2026-10-15", value: 1 }]);
    const st = (await statusBySource(env.DB)).find((x) => x.source === "basicfit");
    expect(st).toMatchObject({ lastOkDay: "2026-10-14", lastRunAt: NOW });

    // Même envoi le matin sans séance encore faite : aucun 0 pour le jour en cours.
    await env.DB.prepare("DELETE FROM daily_metric").run();
    await ingestBasicFit(env.DB, { from: "2026-10-13", to: "2026-10-15", feed: FEED }, NOW);
    const morning = await getSeries(env.DB, ["gym_visits"], "2026-10-13", "2026-10-15");
    expect(morning.gym_visits!.map((p) => p.day)).toEqual(["2026-10-13", "2026-10-14"]);
  });

  it("idempotent : rejouer la même plage ne duplique rien", async () => {
    await ingestBasicFit(env.DB, { from: "2026-10-12", to: "2026-10-14", feed: FEED }, NOW);
    await ingestBasicFit(env.DB, { from: "2026-10-12", to: "2026-10-14", feed: FEED }, NOW + 1_000);
    expect(await getActivities(env.DB, 0, 2_000_000_000)).toHaveLength(2);
  });

  it("flux vide ou inattendu → compteurs à 0, pas d'erreur", async () => {
    const report = await ingestBasicFit(env.DB, { from: "2026-10-12", to: "2026-10-13", feed: {} }, NOW);
    expect(report).toMatchObject({ status: "ok", visits: 0, daysWithData: 2 });
  });
});
