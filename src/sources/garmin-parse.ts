import type { MetricKey } from "../metrics/catalog";
import type { Activity, DailyRow } from "./types";

type J = any; // réponses JSON non typées de l'API Garmin

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

function rows(day: string, entries: [MetricKey, number | null][]): DailyRow[] {
  return entries.flatMap(([metric, value]) => (value === null ? [] : [{ day, metric, value, source: "garmin" as const }]));
}

/** Heure locale encodée en epoch ms (convention Garmin « *Local ») → minutes après midi (0..1439). */
export function minutesAfterNoon(localTsMs: number): number {
  const d = new Date(localTsMs);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return (m - 720 + 1440) % 1440;
}

const toMin = (s: unknown) => {
  const n = nonNeg(s);
  return n === null ? null : Math.round(n / 60);
};

export function parseSleep(day: string, j: J): DailyRow[] {
  const d = j?.dailySleepDTO;
  if (!d) return [];
  const start = num(d.sleepStartTimestampLocal);
  return rows(day, [
    ["sleep_total_min", toMin(d.sleepTimeSeconds)],
    ["sleep_deep_min", toMin(d.deepSleepSeconds)],
    ["sleep_rem_min", toMin(d.remSleepSeconds)],
    ["sleep_awake_min", toMin(d.awakeSleepSeconds)],
    ["sleep_score", nonNeg(d.sleepScores?.overall?.value)],
    ["sleep_start_min", start === null ? null : minutesAfterNoon(start)],
  ]);
}

const HRV_STATUS: Record<string, number> = { POOR: 0, LOW: 1, UNBALANCED: 2, BALANCED: 3 };

export function parseHrv(day: string, j: J): DailyRow[] {
  const s = j?.hrvSummary;
  if (!s) return [];
  return rows(day, [
    ["hrv_night_avg", nonNeg(s.lastNightAvg)],
    ["hrv_status", typeof s.status === "string" && s.status in HRV_STATUS ? HRV_STATUS[s.status] : null],
  ]);
}

export function parseDailySummary(day: string, j: J): DailyRow[] {
  if (!j) return [];
  const mod = nonNeg(j.moderateIntensityMinutes);
  const vig = nonNeg(j.vigorousIntensityMinutes);
  return rows(day, [
    ["steps", nonNeg(j.totalSteps)],
    ["rhr", nonNeg(j.restingHeartRate)],
    ["stress_avg", nonNeg(j.averageStressLevel)],
    ["body_battery_max", nonNeg(j.bodyBatteryHighestValue)],
    ["body_battery_min", nonNeg(j.bodyBatteryLowestValue)],
    ["intensity_min", mod !== null && vig !== null ? mod + 2 * vig : null], // convention Garmin : vigoureux compte double
  ]);
}

export function parseSpo2(day: string, j: J): DailyRow[] {
  return rows(day, [["spo2_avg", nonNeg(j?.averageSpO2)]]);
}

export function parseTrainingStatus(day: string, j: J): DailyRow[] {
  const data = j?.mostRecentTrainingStatus?.latestTrainingStatusData;
  if (!data || typeof data !== "object") return [];
  const dto = Object.values(data as Record<string, J>).find((d) => d?.acuteTrainingLoadDTO)?.acuteTrainingLoadDTO;
  if (!dto) return [];
  return rows(day, [
    ["training_load_acute", nonNeg(dto.dailyTrainingLoadAcute)],
    ["training_load_chronic", nonNeg(dto.dailyTrainingLoadChronic)],
  ]);
}

export function parseMaxMet(day: string, j: J): DailyRow[] {
  const g = Array.isArray(j) ? j[0]?.generic : null;
  return rows(day, [["vo2max", nonNeg(g?.vo2MaxPreciseValue) ?? nonNeg(g?.vo2MaxValue)]]);
}

export function parseActivities(j: J): Activity[] {
  if (!Array.isArray(j)) return [];
  return j.flatMap((a: J) => {
    const start = typeof a?.startTimeGMT === "string" ? Date.parse(a.startTimeGMT.replace(" ", "T") + "Z") : NaN;
    if (a?.activityId === undefined || !Number.isFinite(start)) return [];
    const dur = nonNeg(a.duration);
    return [{
      id: String(a.activityId),
      start_ts: Math.floor(start / 1000),
      type: a.activityType?.typeKey ?? "unknown",
      duration_s: dur === null ? null : Math.round(dur),
      distance_m: nonNeg(a.distance),
      avg_hr: nonNeg(a.averageHR),
      max_hr: nonNeg(a.maxHR),
      calories: nonNeg(a.calories),
      training_load: nonNeg(a.activityTrainingLoad),
      aerobic_te: nonNeg(a.aerobicTrainingEffect),
      anaerobic_te: nonNeg(a.anaerobicTrainingEffect),
    }];
  });
}
