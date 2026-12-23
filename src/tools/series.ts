import { fmt, table } from "../format";
import { CATALOG, isMetricKey, type MetricKey } from "../metrics/catalog";
import { weeklyMeans, type Point } from "../metrics/stats";
import { getSeries } from "../store/db";
import { dayDiff } from "../time";

export async function metricSeries(db: D1Database, metrics: string[], from: string, to: string, agg: "day" | "week"): Promise<string> {
  const unknown = metrics.filter((m) => !isMetricKey(m));
  if (unknown.length) return `Métriques inconnues : ${unknown.join(", ")}. Disponibles : ${Object.keys(CATALOG).join(", ")}`;
  if (from > to || dayDiff(from, to) > 366) return "Plage invalide (from ≤ to, 366 jours maximum).";
  const keys = metrics as MetricKey[];
  const s = await getSeries(db, keys, from, to);
  const view: Record<string, Point[]> = Object.fromEntries(keys.map((k) => [k, agg === "week" ? weeklyMeans(s[k]!) : s[k]!]));
  const days = [...new Set(keys.flatMap((k) => view[k].map((p) => p.day)))].sort();
  if (!days.length) return `Aucune donnée pour ${keys.join(", ")} entre ${from} et ${to}.`;
  const rows = days.map((d) => [d, ...keys.map((k) => {
    const v = view[k].find((p) => p.day === d)?.value;
    return fmt(v, agg === "week" ? Math.max(CATALOG[k].digits, 1) : CATALOG[k].digits);
  })]);
  return table([agg === "week" ? "Semaine du" : "Jour", ...keys.map((k) => `${k} (${CATALOG[k].unit || "—"})`)], rows);
}
