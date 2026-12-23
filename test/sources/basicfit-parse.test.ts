import { describe, expect, it } from "vitest";
import { gymDaily, parseGymVisits } from "../../src/sources/basicfit-parse";

const feed = (activities: Record<string, unknown[]>) => ({ activities });

describe("parseGymVisits", () => {
  it("ne garde que les GYM_VISIT et les range comme activités 'gym'", () => {
    const visits = parseGymVisits(feed({
      "2026-10-15": [
        { type: "GYM_VISIT", status: "DONE", startTime: "2026-10-15T18:30:00Z", clubName: "Calais", clubId: 42 },
        { type: "GROUP_CLASS", startTime: "2026-10-15T19:30:00Z" },
      ],
    }));
    expect(visits).toEqual([{
      id: "basicfit:2026-10-15|2026-10-15T18:30:00Z",
      start_ts: Date.parse("2026-10-15T18:30:00Z") / 1000,
      type: "gym",
      duration_s: null, distance_m: null, avg_hr: null, max_hr: null, calories: null,
      training_load: null, aerobic_te: null, anaerobic_te: null,
    }]);
  });

  it("heure sans fuseau = heure de Paris", () => {
    const [v] = parseGymVisits(feed({ "2026-10-15": [{ type: "GYM_VISIT", startTime: "2026-10-15T20:30:00" }] }));
    expect(v!.start_ts).toBe(Date.parse("2026-10-15T18:30:00Z") / 1000); // CEST = UTC+2
  });

  it("heure seule 'HH:MM' → combinée au jour du flux", () => {
    const [v] = parseGymVisits(feed({ "2026-01-10": [{ type: "GYM_VISIT", startTime: "18:30" }] }));
    expect(v!.start_ts).toBe(Date.parse("2026-01-10T17:30:00Z") / 1000); // CET = UTC+1
  });

  it("sans heure exploitable → midi de Paris, id stable", () => {
    const [v] = parseGymVisits(feed({ "2026-10-15": [{ type: "GYM_VISIT" }] }));
    expect(v!.start_ts).toBe(Date.parse("2026-10-15T10:00:00Z") / 1000);
    expect(v!.id).toBe("basicfit:2026-10-15|");
  });

  it("charge vide ou inattendue → []", () => {
    expect(parseGymVisits(null)).toEqual([]);
    expect(parseGymVisits({})).toEqual([]);
    expect(parseGymVisits(feed({ "2026-10-15": [] }))).toEqual([]);
  });
});

describe("gymDaily", () => {
  it("une valeur par jour demandé, 0 les jours de repos", () => {
    const visits = parseGymVisits(feed({
      "2026-10-15": [
        { type: "GYM_VISIT", startTime: "2026-10-15T08:00:00Z" },
        { type: "GYM_VISIT", startTime: "2026-10-15T17:00:00Z" },
      ],
    }));
    expect(gymDaily(visits, ["2026-10-14", "2026-10-15"])).toEqual([
      { day: "2026-10-14", metric: "gym_visits", value: 0, source: "basicfit" },
      { day: "2026-10-15", metric: "gym_visits", value: 2, source: "basicfit" },
    ]);
  });
});
