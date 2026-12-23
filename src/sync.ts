import { CRON_RESYNC_DAYS_BACK, LATE_SYNC_HOUR } from "./metrics/thresholds";
import { createGarminClient, type GarminTokens } from "./sources/garmin";
import { kvStore } from "./sources/token-store";
import { emptyResult, SourceError, type SourceClient, type SourceErrorStatus, type SourceName, type SourceResult } from "./sources/types";
import { createWithingsClient, type WithingsTokens } from "./sources/withings";
import { logSync, writeResult } from "./store/db";
import { addDays, dayRange, parisDay, parisHour } from "./time";

export interface SyncReport {
  source: SourceName;
  status: "ok" | SourceErrorStatus;
  daysWithData: number;
  error?: string;
}

export async function runSync(db: D1Database, sources: SourceClient[], days: string[], nowMs: number): Promise<SyncReport[]> {
  const nowS = Math.floor(nowMs / 1000);
  const reports: SyncReport[] = [];
  for (const src of sources) {
    let result: SourceResult;
    let status: SyncReport["status"] = "ok";
    let error: string | undefined;
    try {
      result = await src.fetchDays(days);
    } catch (e) {
      const se = e instanceof SourceError ? e : new SourceError("error", e instanceof Error ? e.message : String(e));
      status = se.status;
      error = se.message;
      result = se.partial ?? emptyResult();
    }
    await writeResult(db, result, nowS);
    const withData = new Set(result.daily.map((r) => r.day));
    await logSync(
      db,
      days.map((day) => {
        if (withData.has(day)) return { run_at: nowS, source: src.name, day, status: "ok", error: null };
        if (status !== "ok") return { run_at: nowS, source: src.name, day, status, error: error ?? null };
        return { run_at: nowS, source: src.name, day, status: "no_data", error: null };
      }),
    );
    reports.push({ source: src.name, status, daysWithData: withData.size, ...(error ? { error } : {}) });
  }
  return reports;
}

export function buildSources(env: Env, fetchFn: typeof fetch = fetch): SourceClient[] {
  return [
    createGarminClient(kvStore<GarminTokens>(env.TOKENS, "garmin_tokens"), fetchFn),
    createWithingsClient(
      { clientId: env.WITHINGS_CLIENT_ID, clientSecret: env.WITHINGS_CLIENT_SECRET },
      kvStore<WithingsTokens>(env.TOKENS, "withings_tokens"),
      fetchFn,
    ),
  ];
}

/**
 * Jours à synchroniser par le cron, ou null si ce déclenchement n'est ni celui de 5 h ni celui de 10 h à Paris
 * (chaque heure a deux crons UTC, heure d'hiver et d'été). 5 h : aujourd'hui et les 3 jours précédents.
 * 10 h : la veille et aujourd'hui, pour la nuit terminée après 5 h (13 appels Garmin au lieu de 25).
 */
export function cronDays(scheduledMs: number): string[] | null {
  const hour = parisHour(scheduledMs);
  if (hour !== 5 && hour !== LATE_SYNC_HOUR) return null;
  const today = parisDay(scheduledMs);
  return dayRange(addDays(today, hour === 5 ? -CRON_RESYNC_DAYS_BACK : -1), today);
}
