import { FLAG_METRICS, healthFlags } from "../metrics/flags";
import { getSeries } from "../store/db";
import { addDays, dayRange } from "../time";
import { dropUnfinishedNight, garminSnapshotDay } from "./sleep";

export async function healthFlagsReport(db: D1Database, today: string, days: number): Promise<string> {
  const s = dropUnfinishedNight(await getSeries(db, [...FLAG_METRICS, "sleep_total_min"], addDays(today, -(days + 35)), today), today, await garminSnapshotDay(db));
  const active = healthFlags(s, today);
  const recent = new Map<string, { label: string; last: string; count: number }>();
  for (const d of dayRange(addDays(today, -(days - 1)), addDays(today, -1))) {
    for (const f of healthFlags(s, d)) {
      const cur = recent.get(f.id);
      recent.set(f.id, { label: f.label, last: d, count: (cur?.count ?? 0) + 1 });
    }
  }
  return [
    `# Signaux santé (${today}, historique ${days} j)`,
    "## Actifs aujourd'hui",
    active.length ? active.map((f) => `- **${f.label}** : ${f.detail}`).join("\n") : "- aucun",
    "## Récents",
    recent.size ? [...recent.values()].map((r) => `- ${r.label} : actif ${r.count} jour(s), dernier le ${r.last}`).join("\n") : "- aucun",
    "Seuils : FC repos +5 bpm (7 j vs 28 j précédents) ; SpO2 < 93 % au moins 3 nuits sur 7 ; HRV < baseline − 1σ au moins 5 jours sur 7 ; poids > 1 kg/sem ; coucher σ > 60 min.",
  ].join("\n\n");
}
