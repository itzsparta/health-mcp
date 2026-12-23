import { fmt, table } from "../format";
import { acwr } from "../metrics/acwr";
import { inWindow } from "../metrics/stats";
import { getActivities, getSeries } from "../store/db";
import { getSets } from "../store/workouts";
import { addDays, parisDay } from "../time";

const startOfDayS = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000 - 2 * 3600; // marge fuseau Paris

export async function trainingLoad(db: D1Database, today: string, days: number): Promise<string> {
  const span = Math.max(days, 28);
  const acts = (await getActivities(db, startOfDayS(addDays(today, -(span - 1))), startOfDayS(addDays(today, 2))))
    .filter((a) => {
      const d = parisDay(a.start_ts * 1000);
      return d >= addDays(today, -(span - 1)) && d <= today;
    });
  const loads = acts.filter((a) => a.training_load !== null).map((a) => ({ day: parisDay(a.start_ts * 1000), load: a.training_load! }));
  const r = acwr(loads, today);
  const s = await getSeries(db, ["intensity_min", "vo2max"], addDays(today, -27), today);
  const intensity7 = inWindow(s.intensity_min!, addDays(today, -6), today).reduce((a, p) => a + p.value, 0);
  const vo2 = s.vo2max!.length ? s.vo2max![s.vo2max!.length - 1] : null;
  // La musculation est notée dans l'app Muscu, pas sur la montre : sans cette ligne, « aucune charge » laisserait croire à un arrêt.
  const sets = await getSets(db, startOfDayS(addDays(today, -27)), startOfDayS(addDays(today, 2)));
  const sessions = (since: string) =>
    new Set(sets.filter((x) => parisDay(x.start_ts * 1000) >= since && parisDay(x.start_ts * 1000) <= today).map((x) => x.workout_id)).size;

  const shown = acts.filter((a) => parisDay(a.start_ts * 1000) >= addDays(today, -(days - 1))).reverse();
  const rows = shown.map((a) => [
    parisDay(a.start_ts * 1000),
    a.type,
    fmt(a.duration_s === null ? null : a.duration_s / 60, 0, "min"),
    fmt(a.distance_m === null ? null : a.distance_m / 1000, 2, "km"),
    fmt(a.avg_hr, 0, "bpm"),
    fmt(a.training_load),
    fmt(a.aerobic_te, 1),
  ]);

  return [
    `# Charge d'entraînement (${days} j jusqu'au ${today})`,
    rows.length ? table(["Date", "Type", "Durée", "Distance", "FC moy", "Charge", "TE aérobie"], rows) : "Aucune activité sur la période.",
    `- ACWR : ${r.ratio === null ? "n/d (aucune charge sur 28 j)" : `${r.ratio.toFixed(2)} (${r.zone})`} — aiguë ${r.acute.toFixed(0)}/j, chronique ${r.chronic.toFixed(0)}/j (zone saine 0,8 – 1,5)`,
    `- Musculation (app Muscu) : ${sessions(addDays(today, -6))} séances sur 7 j, ${sessions(addDays(today, -27))} sur 28 j, hors ACWR (pas de charge Garmin) ; détail : workouts`,
    `- Minutes d'intensité sur 7 j : ${intensity7.toFixed(0)} (repère OMS : 150 à 300)`,
    `- VO2 max : ${vo2 ? `${fmt(vo2.value, 1)} (${vo2.day})` : "n/d"}`,
  ].join("\n\n");
}
