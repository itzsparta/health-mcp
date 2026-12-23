import { fmt, signed, table } from "../format";
import type { MetricKey } from "../metrics/catalog";
import { CATALOG } from "../metrics/catalog";
import { recompoVerdict } from "../metrics/recompo";
import { ewma, inWindow, slopePerWeek, weeklyMeans, type Point } from "../metrics/stats";
import { getProfile, getSeries } from "../store/db";
import { addDays } from "../time";

const METRICS: MetricKey[] = ["weight_kg", "fat_mass_kg", "muscle_mass_kg", "fat_pct"];

export async function bodyComposition(db: D1Database, today: string, days: number): Promise<string> {
  // Lissage et pentes sur au moins 90 jours, quelle que soit la période affichée.
  const full = await getSeries(db, METRICS, addDays(today, -(Math.max(days, 90) - 1)), today);
  const from = addDays(today, -(days - 1));
  const s = Object.fromEntries(METRICS.map((m) => [m, inWindow(full[m] ?? [], from, today)])) as typeof full;
  const profile = await getProfile(db);
  const smooth = (m: MetricKey) => ewma(full[m] ?? []);
  const slope28 = (m: MetricKey) => slopePerWeek(inWindow(smooth(m), addDays(today, -27), today));
  const last = (p: Point[]) => (p.length ? p[p.length - 1] : null);

  const rows = METRICS.map((m) => {
    const def = CATALOG[m];
    const raw = last(s[m] ?? []);
    return [
      `${def.label} (${def.unit})`,
      raw ? `${fmt(raw.value, def.digits)} (${raw.day})` : "n/d (aucune pesée)",
      fmt(last(smooth(m))?.value, def.digits),
      signed(slope28(m), 2, `${def.unit}/sem`),
    ];
  });

  const verdict = recompoVerdict(slope28("fat_mass_kg"), slope28("muscle_mass_kg"));
  const fatNow = last(smooth("fat_pct"))?.value ?? null;
  const weightNow = last(smooth("weight_kg"))?.value ?? null;
  const targets: string[] = [];
  if (profile.target_fat_pct) {
    targets.push(`- Cible masse grasse : ${profile.target_fat_pct} % (actuel lissé ${fmt(fatNow, 1, "%")}, écart ${signed(fatNow === null ? null : fatNow - Number(profile.target_fat_pct), 1, "pt")})`);
  }
  if (profile.target_weight_kg) {
    targets.push(`- Cible poids : ${profile.target_weight_kg} kg (actuel lissé ${fmt(weightNow, 1, "kg")}, écart ${signed(weightNow === null ? null : weightNow - Number(profile.target_weight_kg), 1, "kg")})`);
  }

  const weeks = weeklyMeans(s.weight_kg ?? []).map((w) => {
    const mean = (m: MetricKey) => weeklyMeans(s[m] ?? []).find((x) => x.day === w.day)?.value ?? null;
    return [w.day, fmt(w.value, 1), fmt(mean("fat_pct"), 1), fmt(mean("muscle_mass_kg"), 1)];
  });

  return [
    `# Composition corporelle (${days} j jusqu'au ${today})`,
    table(["Métrique", "Dernière pesée", "Tendance lissée", "Pente 28 j"], rows),
    `Verdict recompo : **${verdict}** (pente sur 28 j de la masse grasse et de la masse musculaire lissées, seuil de stabilité ±0,1 kg/sem)`,
    targets.length ? targets.join("\n") : "- Aucune cible définie dans le profil (`target_fat_pct`, `target_weight_kg`).",
    "## Moyennes hebdomadaires",
    weeks.length ? table(["Semaine du", "Poids (kg)", "Masse grasse (%)", "Muscle (kg)"], weeks) : "n/d (aucune pesée sur la période)",
  ].join("\n\n");
}
