import { bedtime, fmt, signed, table } from "../format";
import type { MetricKey } from "../metrics/catalog";
import type { SeriesMap } from "../metrics/flags";
import { baseline, inWindow, mean, slopePerWeek, std } from "../metrics/stats";
import { BASELINE_DAYS } from "../metrics/thresholds";
import { getSeries, statusBySource } from "../store/db";
import { addDays, dayRange, parisDay } from "../time";

const METRICS: MetricKey[] = [
  "sleep_total_min", "sleep_deep_min", "sleep_rem_min", "sleep_score", "sleep_start_min", "hrv_night_avg", "rhr", "body_battery_max",
];

/**
 * Nuit absente pour ces jours (synchro passée avant le réveil, ou montre non portée) : la SpO2, la FC repos et le Body Battery
 * de ces jours ne sont qu'un instantané de début de nuit, on les retire au lieu de les comparer.
 */
export function dropUnfinishedNight(s: SeriesMap, ...days: (string | null)[]): SeriesMap {
  const drop = new Set(days.filter((d): d is string => d !== null && !s.sleep_total_min?.some((p) => p.day === d)));
  if (!drop.size) return s;
  const out: SeriesMap = { ...s };
  for (const m of ["spo2_avg", "rhr", "body_battery_max"] as const) if (out[m]) out[m] = out[m]!.filter((p) => !drop.has(p.day));
  return out;
}

/** Dernière synchro Garmin (epoch secondes), cron ou sync_now. */
export async function lastGarminRun(db: D1Database): Promise<number | null> {
  return (await statusBySource(db)).find((x) => x.source === "garmin")?.lastRunAt ?? null;
}

/** Jour (Paris) de la dernière synchro Garmin : pas resynchronisé depuis sa fin, il n'est qu'un instantané. */
export async function garminSnapshotDay(db: D1Database): Promise<string | null> {
  const last = await lastGarminRun(db);
  return last === null ? null : parisDay(last * 1000);
}

export async function sleepRecovery(db: D1Database, today: string, days: number): Promise<string> {
  const from = addDays(today, -(days - 1));
  const s = dropUnfinishedNight(await getSeries(db, METRICS, addDays(from, -BASELINE_DAYS), today), today, await garminSnapshotDay(db));
  const at = (m: MetricKey, day: string) => s[m]!.find((p) => p.day === day)?.value ?? null;

  const rows = dayRange(from, today).reverse().map((day) => {
    const total = at("sleep_total_min", day);
    const start = at("sleep_start_min", day);
    return [
      day,
      total === null ? "n/d" : `${(total / 60).toFixed(1)} h`,
      fmt(at("sleep_deep_min", day), 0, "min"),
      fmt(at("sleep_rem_min", day), 0, "min"),
      fmt(at("sleep_score", day)),
      start === null ? "n/d" : bedtime(start),
      fmt(at("hrv_night_avg", day), 0, "ms"),
      fmt(at("rhr", day), 0, "bpm"),
      fmt(at("body_battery_max", day)),
    ];
  });

  const beds = inWindow(s.sleep_start_min!, from, today).map((p) => p.value);
  const bedStd = std(beds);
  const hrvRecent = mean(inWindow(s.hrv_night_avg!, addDays(today, -6), today).map((p) => p.value));
  const hrvBase = baseline(s.hrv_night_avg!, addDays(today, -6), BASELINE_DAYS);
  const rhrSlope = slopePerWeek(inWindow(s.rhr!, from, today));

  return [
    `# Sommeil et récupération (${days} nuits jusqu'au ${today})`,
    table(["Nuit", "Sommeil", "Profond", "Paradoxal", "Score", "Coucher", "HRV", "FC repos", "Body Battery max"], rows),
    `- Régularité du coucher : ${bedStd === null ? "n/d (moins de 2 nuits)" : `écart-type ${bedStd.toFixed(0)} min sur ${beds.length} nuits (moyenne ${bedtime(mean(beds)!)})`}`,
    `- HRV 7 j : ${fmt(hrvRecent, 0, "ms")} contre une baseline 28 j de ${hrvBase.ok ? fmt(hrvBase.mean, 0, "ms") : "insuffisant"}${hrvBase.ok && hrvRecent !== null ? ` (${signed(((hrvRecent - hrvBase.mean) / hrvBase.mean) * 100, 0, "%")})` : ""}`,
    `- Tendance FC repos : ${signed(rhrSlope, 1, "bpm/sem")}`,
  ].join("\n\n");
}
