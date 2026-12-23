import { arrow, fmt, signed, table } from "../format";
import { CATALOG, type MetricKey } from "../metrics/catalog";
import { FLAG_METRICS, healthFlags } from "../metrics/flags";
import { baseline, deviation, inWindow } from "../metrics/stats";
import { BASELINE_DAYS, LATE_SYNC_HOUR } from "../metrics/thresholds";
import { getSeries } from "../store/db";
import { addDays, parisDay, parisHour } from "../time";
import { dropUnfinishedNight, lastGarminRun } from "./sleep";
import { freshnessLines } from "./status";

const NIGHT: MetricKey[] = ["sleep_total_min", "sleep_score", "sleep_deep_min", "hrv_night_avg", "spo2_avg"];
const DAY_BEFORE: MetricKey[] = ["rhr", "stress_avg", "body_battery_max", "steps", "intensity_min"];
const BODY: MetricKey[] = ["weight_kg", "fat_pct", "muscle_mass_kg"];
const ALL = [...new Set<MetricKey>([...NIGHT, ...DAY_BEFORE, ...BODY, ...FLAG_METRICS])];

export async function dailyBriefing(db: D1Database, date: string): Promise<string> {
  const lastRun = await lastGarminRun(db);
  const snapshot = lastRun === null ? null : parisDay(lastRun * 1000);
  // La synchro de 10 h (ou un sync_now plus tard) a eu sa chance de récupérer la nuit du jour évalué.
  const afterLateSync = snapshot !== null && (snapshot > date || (snapshot === date && parisHour(lastRun! * 1000) >= LATE_SYNC_HOUR));
  const s = dropUnfinishedNight(await getSeries(db, ALL, addDays(date, -40), date), date, snapshot);
  const nightMissing = !s.sleep_total_min!.some((p) => p.day === date);

  const line = (m: MetricKey, day: string | null, missing: string, dated = false): string[] => {
    const def = CATALOG[m];
    const series = s[m]!;
    const p = day === null ? undefined : series.find((x) => x.day === day);
    const b = baseline(series, day ?? date, BASELINE_DAYS);
    const base = b.ok ? fmt(b.mean, def.digits) : `insuffisant (${b.n}/7)`;
    if (!p) return [def.label, `n/d (${missing})`, base, "n/d", "n/d", "="];
    const d = deviation(p.value, b);
    const value = fmt(p.value, def.digits, def.unit === "min" || def.unit === "" ? "" : def.unit) + (dated ? ` (${day})` : "");
    return [def.label, value, base, signed(d?.pct, 0, "%"), fmt(d?.z, 1), arrow(d?.z ?? null, def.better)];
  };

  const yesterday = addDays(date, -1);
  // Chaque métrique du corps à sa dernière mesure sur 7 j : une pesée sans impédance n'a ni gras ni muscle.
  const lastIn7 = (m: MetricKey) => inWindow(s[m]!, addDays(date, -6), date).at(-1)?.day ?? null;
  const weighDay = lastIn7("weight_kg");

  const rows = [
    ...NIGHT.map((m) => line(m, date, `pas de donnée le ${date}`)),
    // Veille synchronisée pour la dernière fois pendant la journée (cron de 5 h pas encore passé, ou en échec) : chiffres partiels.
    ...DAY_BEFORE.map((m) => snapshot === yesterday
      ? line(m, null, `journée du ${yesterday} synchronisée avant sa fin`)
      : line(m, yesterday, `pas de donnée le ${yesterday}`)),
    ...BODY.map((m) => line(m, lastIn7(m), weighDay ? "aucune mesure depuis 7 j" : "aucune pesée depuis 7 j", lastIn7(m) !== weighDay)),
  ];
  const flags = healthFlags(s, date);

  return [
    `# Briefing du ${date}`,
    `Nuit = nuit qui se termine le ${date} ; activité et FC repos = journée complète du ${yesterday} ; corps = dernière mesure sur 7 j${weighDay ? ` (pesée du ${weighDay})` : ""}. Baseline = 28 j précédents.`,
    table(["Métrique", "Valeur", "Baseline 28 j", "Écart", "z", "Tendance"], rows),
    ...(!nightMissing ? [] : afterLateSync
      ? [`Nuit du ${date} absente malgré une synchro après ${LATE_SYNC_HOUR} h (montre non portée, pas synchronisée avec le téléphone, ou synchro en échec : voir Fraîcheur) : relancer sync_now une fois la montre synchronisée ; SpO2 et FC repos partielles de ce jour ignorées.`]
      : [`Nuit du ${date} absente (pas encore synchronisée : la synchro de ${LATE_SYNC_HOUR} h la récupère, ou sync_now dès que la montre a synchronisé avec le téléphone) ; SpO2 et FC repos partielles de ce jour ignorées.`]),
    "## Signaux",
    flags.length ? flags.map((f) => `- **${f.label}** : ${f.detail}`).join("\n") : "- aucun",
    "## Fraîcheur",
    await freshnessLines(db, date),
  ].join("\n\n");
}
