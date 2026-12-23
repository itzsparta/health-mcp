import { addDays, dayDiff, mondayOf } from "../time";
import { EWMA_ALPHA, MIN_BASELINE_N } from "./thresholds";

export interface Point { day: string; value: number }
export type Baseline = { ok: true; mean: number; std: number; n: number } | { ok: false; n: number };

export function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

export function std(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const m = mean(xs)!;
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

const byDay = (a: Point, b: Point) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0);

export function inWindow(series: Point[], from: string, to: string): Point[] {
  return series.filter((p) => p.day >= from && p.day <= to).sort(byDay);
}

/** Baseline sur les `days` jours qui précèdent `day` (jour exclu). */
export function baseline(series: Point[], day: string, days: number): Baseline {
  const vals = inWindow(series, addDays(day, -days), addDays(day, -1)).map((p) => p.value);
  if (vals.length < MIN_BASELINE_N) return { ok: false, n: vals.length };
  return { ok: true, mean: mean(vals)!, std: std(vals)!, n: vals.length };
}

export function deviation(value: number, b: Baseline): { pct: number | null; z: number | null } | null {
  if (!b.ok) return null;
  return {
    pct: b.mean !== 0 ? ((value - b.mean) / Math.abs(b.mean)) * 100 : null,
    z: b.std > 0 ? (value - b.mean) / b.std : null,
  };
}

export function ewma(series: Point[], alpha = EWMA_ALPHA): Point[] {
  let prev: number | null = null;
  return [...series].sort(byDay).map((p) => {
    prev = prev === null ? p.value : alpha * p.value + (1 - alpha) * prev;
    return { day: p.day, value: prev };
  });
}

/** Pente par moindres carrés, en unités par semaine (x = jours écoulés). */
export function slopePerWeek(series: Point[]): number | null {
  if (series.length < 2) return null;
  const sorted = [...series].sort(byDay);
  const xs = sorted.map((p) => dayDiff(sorted[0].day, p.day));
  const ys = sorted.map((p) => p.value);
  const mx = mean(xs)!;
  const my = mean(ys)!;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  return sxx === 0 ? null : (sxy / sxx) * 7;
}

/** Moyenne par semaine ; `day` du résultat = lundi de la semaine. */
export function weeklyMeans(series: Point[]): Point[] {
  const groups = new Map<string, number[]>();
  for (const p of series) {
    const k = mondayOf(p.day);
    groups.set(k, [...(groups.get(k) ?? []), p.value]);
  }
  return [...groups.entries()].map(([day, vals]) => ({ day, value: mean(vals)! })).sort(byDay);
}
