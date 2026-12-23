import { table } from "../format";
import { getActivities, getSeries, statusBySource } from "../store/db";
import { addDays, dayRange, mondayOf, parisDay } from "../time";

const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const startOfDayS = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000 - 2 * 3600; // marge fuseau Paris

export async function gymVisits(db: D1Database, today: string, days: number): Promise<string> {
  const from = addDays(today, -(days - 1));
  const weekFrom = mondayOf(from); // tableau hebdo sur semaines entières
  const day = (a: { start_ts: number }) => parisDay(a.start_ts * 1000);
  const all = (await getActivities(db, startOfDayS(weekFrom), startOfDayS(addDays(today, 2))))
    .filter((a) => a.type === "gym" && day(a) >= weekFrom && day(a) <= today);
  const visits = all.filter((a) => day(a) >= from);

  // Jour couvert = présent dans gym_visits (0 = pas de séance), sauf à partir du jour du dernier envoi, encore en cours à l'envoi.
  const lastRun = (await statusBySource(db)).find((x) => x.source === "basicfit")?.lastRunAt ?? null;
  const pushDay = lastRun === null ? null : parisDay(lastRun * 1000);
  const covered = new Set((await getSeries(db, ["gym_visits"], weekFrom, today)).gym_visits!
    .map((p) => p.day).filter((d) => pushDay === null || d < pushDay));
  const lastCovered = [...covered].sort().at(-1) ?? null;

  if (!visits.length) {
    if (![...covered].some((d) => d >= from)) {
      return `Aucune donnée Basic-Fit sur ${days} j (jusqu'au ${today}) : nombre de séances inconnu, pas zéro. Vérifier data_status ; les séances de l'app Muscu sont dans workouts.`;
    }
    return `Aucune séance en salle sur ${days} j (jusqu'au ${today}). Vérifier data_status si la source basicfit est en erreur.`;
  }

  const yesterday = addDays(today, -1);
  const weeks = dayRange(weekFrom, today).filter((d) => d === mondayOf(d)).map((w) => {
    const n = all.filter((a) => mondayOf(day(a)) === w).length;
    const expected = dayRange(w, addDays(w, 6)).filter((d) => d <= yesterday);
    const missing = expected.filter((d) => !covered.has(d)).length;
    return [w, missing === 0 ? String(n) : missing === expected.length && n === 0 ? "n/d" : `${n} (${missing} j sans données)`];
  });
  // Un envoi la veille couvre jusqu'à l'avant-veille : alerte à partir de deux jours sans envoi.
  const stale = lastCovered !== null && lastCovered < addDays(yesterday, -1)
    ? [`⚠ Basic-Fit : pas de données après le ${lastCovered}${pushDay ? ` (dernier envoi le ${pushDay})` : ""} ; n/d n'est pas 0 séance. Les séances de l'app Muscu sont dans workouts.`]
    : [];
  const lines = [...visits].reverse().map((v) => `- ${day(v)} ${timeFmt.format(new Date(v.start_ts * 1000))}`);
  return [
    `# Salle de sport (${days} j jusqu'au ${today})`,
    `${visits.length} séances sur ${days} j.`,
    ...stale,
    table(["Semaine du", "Séances"], weeks),
    "Séances (heure de Paris) :",
    lines.join("\n"),
  ].join("\n\n");
}
