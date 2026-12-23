import { addDays } from "../time";
import type { MetricKey } from "./catalog";
import { ewma, inWindow, mean, slopePerWeek, std, type Point } from "./stats";
import {
  BEDTIME_MIN_N, BEDTIME_STD_MAX_MIN, HRV_LOW_DAYS, MIN_BASELINE_N, RHR_DRIFT_BPM, RHR_MIN_RECENT_N,
  SPO2_LOW_NIGHTS, SPO2_LOW_PCT, WEIGHT_MIN_N, WEIGHT_SWING_KG_PER_WEEK,
} from "./thresholds";

export type SeriesMap = Partial<Record<MetricKey, Point[]>>;
export type FlagId = "rhr_drift" | "spo2_low" | "hrv_low" | "weight_swing" | "bedtime_irregular";
export interface Flag { id: FlagId; label: string; detail: string }

export const FLAG_METRICS: MetricKey[] = ["rhr", "spo2_avg", "hrv_night_avg", "weight_kg", "sleep_start_min"];

export function healthFlags(s: SeriesMap, day: string): Flag[] {
  const flags: Flag[] = [];
  const recent = (k: MetricKey) => inWindow(s[k] ?? [], addDays(day, -6), day);
  const reference = (k: MetricKey) => inWindow(s[k] ?? [], addDays(day, -34), addDays(day, -7));
  const values = (p: Point[]) => p.map((x) => x.value);

  const rRecent = values(recent("rhr"));
  const rRef = values(reference("rhr"));
  if (rRecent.length >= RHR_MIN_RECENT_N && rRef.length >= MIN_BASELINE_N) {
    const m7 = mean(rRecent)!;
    const m28 = mean(rRef)!;
    if (m7 - m28 > RHR_DRIFT_BPM) {
      flags.push({
        id: "rhr_drift",
        label: "FC repos en hausse",
        detail: `moyenne 7 j ${m7.toFixed(1)} bpm contre ${m28.toFixed(1)} bpm sur les 28 j précédents (+${(m7 - m28).toFixed(1)})`,
      });
    }
  }

  const lowSpo2 = recent("spo2_avg").filter((p) => p.value < SPO2_LOW_PCT);
  if (lowSpo2.length >= SPO2_LOW_NIGHTS) {
    flags.push({
      id: "spo2_low",
      label: "SpO2 nocturne basse répétée",
      detail: `${lowSpo2.length} nuits sous ${SPO2_LOW_PCT} % sur 7 (${lowSpo2.map((p) => `${p.day} : ${p.value} %`).join(", ")})`,
    });
  }

  const hRef = values(reference("hrv_night_avg"));
  if (hRef.length >= MIN_BASELINE_N) {
    const limit = mean(hRef)! - std(hRef)!;
    const low = recent("hrv_night_avg").filter((p) => p.value < limit);
    if (low.length >= HRV_LOW_DAYS) {
      flags.push({
        id: "hrv_low",
        label: "HRV durablement basse",
        detail: `${low.length} jours sur 7 sous ${limit.toFixed(0)} ms (baseline − 1σ, référence ${mean(hRef)!.toFixed(0)} ms)`,
      });
    }
  }

  // EWMA calculée sur toute la série chargée (amorçage avant la fenêtre), pente sur les 14 derniers jours.
  const w = inWindow(s.weight_kg ?? [], addDays(day, -13), day);
  if (w.length >= WEIGHT_MIN_N) {
    const smoothed = ewma((s.weight_kg ?? []).filter((p) => p.day <= day));
    const slope = slopePerWeek(inWindow(smoothed, addDays(day, -13), day));
    if (slope !== null && Math.abs(slope) > WEIGHT_SWING_KG_PER_WEEK) {
      flags.push({
        id: "weight_swing",
        label: "Variation de poids rapide",
        detail: `tendance ${slope > 0 ? "+" : ""}${slope.toFixed(2)} kg/semaine sur 14 j`,
      });
    }
  }

  const bed = values(inWindow(s.sleep_start_min ?? [], addDays(day, -13), day));
  if (bed.length >= BEDTIME_MIN_N) {
    const sd = std(bed)!;
    if (sd > BEDTIME_STD_MAX_MIN) {
      flags.push({
        id: "bedtime_irregular",
        label: "Horaires de coucher irréguliers",
        detail: `écart-type ${sd.toFixed(0)} min sur ${bed.length} nuits (14 j)`,
      });
    }
  }

  return flags;
}
