import { parisDay, parisHour } from "../time";
import type { Activity, DailyRow } from "./types";

const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/;

/** Heure de Paris sans fuseau ("2026-10-15T20:30:00") → epoch secondes. */
function parisLocalToEpochS(local: string): number | null {
  const asUtc = Date.parse(`${local}Z`);
  if (Number.isNaN(asUtc)) return null;
  let offsetH = parisHour(asUtc) - new Date(asUtc).getUTCHours();
  if (offsetH > 12) offsetH -= 24;
  if (offsetH < -12) offsetH += 24;
  return (asUtc - offsetH * 3_600_000) / 1000;
}

function startTs(day: string, startTime: unknown): number {
  if (typeof startTime === "string") {
    const hhmm = /^\d{1,2}:\d{2}$/.test(startTime) ? `${day}T${startTime.padStart(5, "0")}:00` : null;
    const full = hhmm ?? startTime;
    const ts = HAS_ZONE.test(full) ? Date.parse(full) / 1000 : parisLocalToEpochS(full);
    if (ts !== null && !Number.isNaN(ts)) return ts;
  }
  return parisLocalToEpochS(`${day}T12:00:00`)!;
}

/** Flux /activities → visites en salle (GYM_VISIT) rangées comme activités de type "gym". */
export function parseGymVisits(j: any): Activity[] {
  const byDay = j?.activities;
  if (!byDay || typeof byDay !== "object") return [];
  return Object.entries(byDay).flatMap(([day, entries]) =>
    (Array.isArray(entries) ? entries : [])
      .filter((e: any) => e?.type === "GYM_VISIT")
      .map((e: any) => ({
        id: `basicfit:${day}|${typeof e.startTime === "string" ? e.startTime : ""}`,
        start_ts: startTs(day, e.startTime),
        type: "gym",
        duration_s: null, distance_m: null, avg_hr: null, max_hr: null, calories: null,
        training_load: null, aerobic_te: null, anaerobic_te: null,
      })),
  );
}

/** Nombre de visites par jour demandé (0 les jours de repos : « pas de séance » est une donnée). */
export function gymDaily(visits: Activity[], days: string[]): DailyRow[] {
  const count = new Map<string, number>();
  for (const v of visits) {
    const d = parisDay(v.start_ts * 1000);
    count.set(d, (count.get(d) ?? 0) + 1);
  }
  return days.map((day) => ({ day, metric: "gym_visits" as const, value: count.get(day) ?? 0, source: "basicfit" as const }));
}
