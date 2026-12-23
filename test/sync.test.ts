import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { cronDays, runSync } from "../src/sync";
import { getSeries } from "../src/store/db";
import { emptyResult, SourceError, type SourceClient, type SourceResult } from "../src/sources/types";

const NOW = Date.parse("2026-10-09T05:00:00Z");
const ok = (name: "garmin" | "withings", r: SourceResult): SourceClient => ({ name, fetchDays: async () => r });
const failing = (name: "garmin" | "withings", err: SourceError): SourceClient => ({ name, fetchDays: async () => { throw err; } });

const garminResult = (): SourceResult => {
  const r = emptyResult();
  r.daily.push({ day: "2026-10-07", metric: "rhr", value: 50, source: "garmin" });
  return r;
};

async function logRows() {
  const { results } = await env.DB.prepare("SELECT source, day, status, error FROM sync_log ORDER BY source, day").all();
  return results;
}

describe("runSync", () => {
  it("écrit les données et journalise ok / no_data par jour", async () => {
    const reports = await runSync(env.DB, [ok("garmin", garminResult())], ["2026-10-07", "2026-10-08"], NOW);
    expect(reports).toEqual([{ source: "garmin", status: "ok", daysWithData: 1 }]);
    expect(await logRows()).toEqual([
      { source: "garmin", day: "2026-10-07", status: "ok", error: null },
      { source: "garmin", day: "2026-10-08", status: "no_data", error: null },
    ]);
  });

  it("est idempotent", async () => {
    await runSync(env.DB, [ok("garmin", garminResult())], ["2026-10-07"], NOW);
    await runSync(env.DB, [ok("garmin", garminResult())], ["2026-10-07"], NOW + 1000);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM daily_metric").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("rate-limit en cours de route : partiel écrit, jours restants rate_limited, l'autre source passe", async () => {
    const withings = emptyResult();
    withings.daily.push({ day: "2026-10-08", metric: "weight_kg", value: 72, source: "withings" });
    const reports = await runSync(
      env.DB,
      [failing("garmin", new SourceError("rate_limited", "Garmin : 429", garminResult())), ok("withings", withings)],
      ["2026-10-07", "2026-10-08"],
      NOW,
    );
    expect(reports[0]).toEqual({ source: "garmin", status: "rate_limited", daysWithData: 1, error: "Garmin : 429" });
    expect(reports[1].status).toBe("ok");
    const s = await getSeries(env.DB, ["rhr", "weight_kg"], "2026-10-01", "2026-10-31");
    expect(s.rhr).toHaveLength(1);
    expect(s.weight_kg).toHaveLength(1);
    const logs = await logRows();
    expect(logs).toContainEqual({ source: "garmin", day: "2026-10-08", status: "rate_limited", error: "Garmin : 429" });
    expect(logs).toContainEqual({ source: "garmin", day: "2026-10-07", status: "ok", error: null });
  });

  it("erreur non typée → status error", async () => {
    const boom: SourceClient = { name: "withings", fetchDays: async () => { throw new Error("réseau"); } };
    const [r] = await runSync(env.DB, [boom], ["2026-10-08"], NOW);
    expect(r.status).toBe("error");
    expect(r.error).toContain("réseau");
  });
});

describe("cronDays", () => {
  it("5 h heure de Paris : aujourd'hui + 3 jours précédents, pas à 4 h", () => {
    expect(cronDays(Date.parse("2026-01-15T04:00:00Z"))).toEqual(["2026-01-12", "2026-01-13", "2026-01-14", "2026-01-15"]);
    expect(cronDays(Date.parse("2026-01-15T03:00:00Z"))).toBeNull();
    expect(cronDays(Date.parse("2026-07-15T03:00:00Z"))).toEqual(["2026-07-12", "2026-07-13", "2026-07-14", "2026-07-15"]);
  });

  it("seconde synchro à 10 h heure de Paris, sur la veille et aujourd'hui (nuit après le réveil)", () => {
    expect(cronDays(Date.parse("2026-01-15T09:00:00Z"))).toEqual(["2026-01-14", "2026-01-15"]);
    expect(cronDays(Date.parse("2026-01-15T08:00:00Z"))).toBeNull();
    expect(cronDays(Date.parse("2026-07-15T08:00:00Z"))).toEqual(["2026-07-14", "2026-07-15"]);
    expect(cronDays(Date.parse("2026-07-15T09:00:00Z"))).toBeNull();
  });

  it("crons 3, 4, 8 et 9 h UTC : une synchro à 5 h et une à 10 h par jour, changements d'heure compris", () => {
    for (const day of ["2026-01-15", "2026-03-29", "2026-07-15", "2026-10-25"]) {
      const runs = [3, 4, 8, 9].map((h) => cronDays(Date.parse(`${day}T0${h}:00:00Z`)));
      expect(runs.filter((r) => r !== null).map((r) => r!.length)).toEqual([4, 2]);
      expect(runs.every((r) => r === null || r.at(-1) === day)).toBe(true);
    }
  });
});
