import { addDays } from "../time";
import { ACWR_HIGH, ACWR_LOW } from "./thresholds";

export interface LoadPoint { day: string; load: number }
export interface AcwrResult {
  acute: number;
  chronic: number;
  ratio: number | null;
  zone: "surcharge" | "sous-charge" | "ok" | null;
}

/** Charge aiguë = moyenne journalière sur 7 j ; chronique = sur 28 j (jour inclus). */
export function acwr(loads: LoadPoint[], day: string): AcwrResult {
  const sumSince = (daysBack: number) =>
    loads.filter((l) => l.day > addDays(day, -daysBack) && l.day <= day).reduce((a, l) => a + l.load, 0);
  const acute = sumSince(7) / 7;
  const chronic = sumSince(28) / 28;
  if (chronic === 0) return { acute, chronic, ratio: null, zone: null };
  const ratio = acute / chronic;
  return { acute, chronic, ratio, zone: ratio > ACWR_HIGH ? "surcharge" : ratio < ACWR_LOW ? "sous-charge" : "ok" };
}
