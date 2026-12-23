import { MAX_SYNC_DAYS, SYNC_NOW_COOLDOWN_S } from "../metrics/thresholds";
import type { SourceClient } from "../sources/types";
import { getSeries, lastRunAt, statusBySource } from "../store/db";
import { runSync } from "../sync";
import { addDays, dayDiff, dayRange, parisDay } from "../time";

const iso = (s: number | null) => (s === null ? "jamais" : new Date(s * 1000).toISOString().replace(".000Z", "Z"));

export async function freshnessLines(db: D1Database, today: string): Promise<string> {
  const st = await statusBySource(db);
  // Un statut « ok » vieux de plusieurs jours reste une donnée périmée.
  const age = (s: number | null) => (s === null ? 0 : dayDiff(parisDay(s * 1000), today));
  return st
    .map((x) => `- ${x.source} : dernière synchro ${iso(x.lastRunAt)} (${x.lastStatus ?? "aucune"})${age(x.lastRunAt) >= 2 ? `, ⚠ il y a ${age(x.lastRunAt)} j` : ""}${x.lastError ? ` — ${x.lastError}` : ""} ; dernier jour avec données : ${x.lastOkDay ?? "aucun"}`)
    .join("\n");
}

export async function dataStatus(db: D1Database, today: string): Promise<string> {
  const from = addDays(today, -13);
  const s = await getSeries(db, ["sleep_total_min", "weight_kg"], from, today);
  const missing = (pts: { day: string }[]) => {
    const have = new Set(pts.map((p) => p.day));
    return dayRange(from, today).filter((d) => !have.has(d));
  };
  const noSleep = missing(s.sleep_total_min!);
  const noWeigh = missing(s.weight_kg!);
  return [
    `# État des données (${today})`,
    await freshnessLines(db, today),
    `- Nuits sans sommeil enregistré (14 j) : ${noSleep.length ? noSleep.join(", ") : "aucune"}`,
    `- Jours sans pesée (14 j) : ${noWeigh.length ? `${noWeigh.length} (${noWeigh.join(", ")})` : "aucun"}`,
  ].join("\n");
}

export async function syncNow(db: D1Database, sources: SourceClient[], today: string, days: number, nowMs: number): Promise<string> {
  const last = await lastRunAt(db);
  const nowS = Math.floor(nowMs / 1000);
  if (last !== null && nowS - last < SYNC_NOW_COOLDOWN_S) {
    return `Synchro refusée : la dernière date de ${Math.round((nowS - last) / 60)} min (minimum 15 min, pour protéger le compte Garmin).`;
  }
  const n = Math.min(Math.max(1, Math.floor(days)), MAX_SYNC_DAYS);
  const reports = await runSync(db, sources, dayRange(addDays(today, -(n - 1)), today), nowMs);
  return [
    `Synchro terminée sur ${n} jour(s)${days > MAX_SYNC_DAYS ? ` (plafonné à ${MAX_SYNC_DAYS})` : ""} :`,
    ...reports.map((r) => `- ${r.source} : ${r.status}, ${r.daysWithData} jour(s) avec données${r.error ? ` — ${r.error}` : ""}`),
  ].join("\n");
}
