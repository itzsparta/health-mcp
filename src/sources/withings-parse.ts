import type { MetricKey } from "../metrics/catalog";
import { parisDay } from "../time";
import type { BodyMeasure, DailyRow } from "./types";

const TYPES: Record<number, keyof Omit<BodyMeasure, "ts" | "water_pct"> | "water_kg"> = {
  1: "weight_kg", 6: "fat_pct", 8: "fat_kg", 76: "muscle_kg", 77: "water_kg", 88: "bone_kg", 170: "visceral",
};
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

export function parseMeasureGroups(j: any): BodyMeasure[] {
  const groups = j?.body?.measuregrps;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((g: any) => {
    const m: Record<string, number> = {};
    for (const x of g?.measures ?? []) {
      const key = TYPES[x?.type];
      if (key && typeof x.value === "number" && typeof x.unit === "number") m[key] = round(x.value * 10 ** x.unit);
    }
    if (typeof g?.date !== "number" || Object.keys(m).length === 0) return [];
    return [{
      ts: g.date,
      weight_kg: m.weight_kg ?? null,
      fat_pct: m.fat_pct ?? null,
      fat_kg: m.fat_kg ?? null,
      muscle_kg: m.muscle_kg ?? null,
      water_pct: m.water_kg !== undefined && m.weight_kg ? round((m.water_kg / m.weight_kg) * 100, 2) : null,
      bone_kg: m.bone_kg ?? null,
      visceral: m.visceral ?? null,
    }];
  });
}

const DAILY: [keyof BodyMeasure, MetricKey][] = [
  ["weight_kg", "weight_kg"], ["fat_pct", "fat_pct"], ["fat_kg", "fat_mass_kg"], ["muscle_kg", "muscle_mass_kg"],
  ["water_pct", "water_pct"], ["bone_kg", "bone_kg"], ["visceral", "visceral_fat"],
];

/** Une pesée refaite dans ce délai remplace la précédente (on se repèse quand la première semble fausse). */
const REWEIGH_S = 10 * 60;

/**
 * Valeur journalière = première pesée du jour (Paris) qui contient la métrique.
 * Une pesée suivie d'une autre en moins de 10 min est ignorée : c'est la dernière de la série qui compte
 * (le 30/09/2026, 2,99 % de graisse à 07:27 puis 11,4 % à 07:28).
 */
export function morningDaily(measures: BodyMeasure[]): DailyRow[] {
  const all = [...measures].sort((a, b) => a.ts - b.ts);
  const sorted = all.filter((m, i) => i === all.length - 1 || all[i + 1]!.ts - m.ts > REWEIGH_S);
  const seen = new Set<string>();
  const out: DailyRow[] = [];
  for (const m of sorted) {
    const day = parisDay(m.ts * 1000);
    for (const [field, metric] of DAILY) {
      const v = m[field];
      if (v === null || seen.has(`${day}|${metric}`)) continue;
      seen.add(`${day}|${metric}`);
      out.push({ day, metric, value: v, source: "withings" });
    }
  }
  return out;
}
