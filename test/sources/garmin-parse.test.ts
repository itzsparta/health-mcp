import { describe, expect, it } from "vitest";
import {
  minutesAfterNoon, parseActivities, parseDailySummary, parseHrv, parseMaxMet, parseSleep, parseSpo2, parseTrainingStatus,
} from "../../src/sources/garmin-parse";

const D = "2026-10-08";
const val = (rows: { metric: string; value: number }[], m: string) => rows.find((r) => r.metric === m)?.value;

describe("garmin-parse", () => {
  it("parseSleep convertit secondes → minutes et heure de coucher", () => {
    const rows = parseSleep(D, {
      dailySleepDTO: {
        sleepTimeSeconds: 27000, deepSleepSeconds: 5400, remSleepSeconds: 6000, awakeSleepSeconds: 900,
        sleepScores: { overall: { value: 82 } },
        sleepStartTimestampLocal: Date.parse("2026-10-07T23:30:00Z"), // heure locale encodée comme UTC
      },
    });
    expect(val(rows, "sleep_total_min")).toBe(450);
    expect(val(rows, "sleep_deep_min")).toBe(90);
    expect(val(rows, "sleep_score")).toBe(82);
    expect(val(rows, "sleep_start_min")).toBe(690);
    expect(rows.every((r) => r.day === D && r.source === "garmin")).toBe(true);
  });
  it("parseSleep : nuit absente → aucune ligne, champs null ignorés", () => {
    expect(parseSleep(D, { dailySleepDTO: null })).toEqual([]);
    expect(parseSleep(D, null)).toEqual([]);
    const rows = parseSleep(D, { dailySleepDTO: { sleepTimeSeconds: 27000, deepSleepSeconds: null } });
    expect(rows.map((r) => r.metric)).toEqual(["sleep_total_min"]);
  });
  it("minutesAfterNoon gère le passage de minuit", () => {
    expect(minutesAfterNoon(Date.parse("2026-10-08T01:00:00Z"))).toBe(780);
    expect(minutesAfterNoon(Date.parse("2026-10-07T22:00:00Z"))).toBe(600);
  });
  it("parseHrv : moyenne et statut codé", () => {
    const rows = parseHrv(D, { hrvSummary: { lastNightAvg: 58, status: "BALANCED" } });
    expect(val(rows, "hrv_night_avg")).toBe(58);
    expect(val(rows, "hrv_status")).toBe(3);
    expect(parseHrv(D, { hrvSummary: { lastNightAvg: null, status: "NONE" } })).toEqual([]);
  });
  it("parseDailySummary : ignore les sentinelles négatives (-1, -2)", () => {
    const rows = parseDailySummary(D, {
      totalSteps: 10234, restingHeartRate: 48, averageStressLevel: -1,
      bodyBatteryHighestValue: 92, bodyBatteryLowestValue: 15,
      moderateIntensityMinutes: 20, vigorousIntensityMinutes: 15,
    });
    expect(val(rows, "steps")).toBe(10234);
    expect(val(rows, "rhr")).toBe(48);
    expect(val(rows, "stress_avg")).toBeUndefined();
    expect(val(rows, "intensity_min")).toBe(50);
  });
  it("parseSpo2, parseMaxMet, parseTrainingStatus", () => {
    expect(val(parseSpo2(D, { averageSpO2: 95 }), "spo2_avg")).toBe(95);
    expect(val(parseMaxMet(D, [{ generic: { vo2MaxPreciseValue: 51.3 } }]), "vo2max")).toBe(51.3);
    expect(parseMaxMet(D, [])).toEqual([]);
    const ts = parseTrainingStatus(D, {
      mostRecentTrainingStatus: {
        latestTrainingStatusData: { "123": { acuteTrainingLoadDTO: { dailyTrainingLoadAcute: 410, dailyTrainingLoadChronic: 380 } } },
      },
    });
    expect(val(ts, "training_load_acute")).toBe(410);
    expect(val(ts, "training_load_chronic")).toBe(380);
    expect(parseTrainingStatus(D, {})).toEqual([]);
  });
  it("parseActivities", () => {
    const acts = parseActivities([
      {
        activityId: 999, startTimeGMT: "2026-10-08 17:00:00", activityType: { typeKey: "lap_swimming" },
        duration: 2700.4, distance: 2000, averageHR: 128, maxHR: 160, calories: 450,
        activityTrainingLoad: 95.2, aerobicTrainingEffect: 3.1, anaerobicTrainingEffect: 0.8,
      },
    ]);
    expect(acts).toEqual([{
      id: "999", start_ts: Date.parse("2026-10-08T17:00:00Z") / 1000, type: "lap_swimming", duration_s: 2700,
      distance_m: 2000, avg_hr: 128, max_hr: 160, calories: 450, training_load: 95.2, aerobic_te: 3.1, anaerobic_te: 0.8,
    }]);
    expect(parseActivities(null)).toEqual([]);
  });
});
