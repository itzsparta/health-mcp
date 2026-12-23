import { gymDaily, parseGymVisits } from "./sources/basicfit-parse";
import { logSync, writeResult } from "./store/db";
import { dayRange, parisDay } from "./time";

export interface BasicFitPush { from: string; to: string; feed: unknown }
export interface IngestReport { source: "basicfit"; status: "ok"; daysWithData: number; visits: number }

/**
 * Basic-Fit bloque les IP de Cloudflare : le PC lit l'API de l'appli et pousse le flux /activities brut ici.
 * Les jours de la plage sans séance valent 0 (« pas de séance » est une donnée), sauf à partir du jour de l'envoi :
 * encore en cours, il n'a de compteur que s'il a déjà une séance, et seuls les jours finis entrent au journal.
 */
export async function ingestBasicFit(db: D1Database, push: BasicFitPush, nowS: number): Promise<IngestReport> {
  const days = dayRange(push.from, push.to);
  const wanted = new Set(days);
  const today = parisDay(nowS * 1000);
  const closed = days.filter((d) => d < today);
  const activities = parseGymVisits(push.feed).filter((a) => wanted.has(parisDay(a.start_ts * 1000)));
  await writeResult(db, {
    daily: gymDaily(activities, days).filter((r) => r.day < today || r.value > 0),
    body: [],
    activities,
    raw: [{ source: "basicfit", endpoint: "activities", day: push.to, json: JSON.stringify(push.feed) }],
  }, nowS);
  await logSync(db, closed.map((day) => ({ run_at: nowS, source: "basicfit" as const, day, status: "ok", error: null })));
  return { source: "basicfit", status: "ok", daysWithData: closed.length, visits: activities.length };
}
