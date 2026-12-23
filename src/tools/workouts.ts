import { fmt, table } from "../format";
import { getSets, type SetRow } from "../store/workouts";
import { addDays, mondayOf, parisDay } from "../time";

// Carnet de musculation (app Muscu) : séances, volume, records et 1RM estimé.

const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const startOfDayS = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000 - 2 * 3600; // marge fuseau Paris

/** Séries de travail : échauffements exclus, poids et reps renseignés. */
const isWork = (s: SetRow) => s.kind !== "warmup" && s.reps !== null && s.reps > 0 && s.weight_kg !== null;

/** 1RM estimé (Epley), seulement de 1 à 10 reps : au-delà la formule surestime. */
/** Charge équivalente à `reps` reps d'une série weight × r (Epley), arrondie à 0,1 kg. Même formule que l'app. */
export function equivalentLoad(weight: number, r: number, reps: number): number {
  return Math.round(((weight * (1 + r / 30)) / (1 + reps / 30)) * 10) / 10;
}

export function e1rm(weight: number, reps: number): number | null {
  if (reps < 1 || reps > 10 || weight <= 0) return null;
  return reps === 1 ? weight : weight * (1 + reps / 30);
}

async function setsInWindow(db: D1Database, today: string, days: number) {
  const from = addDays(today, -(days - 1));
  const rows = (await getSets(db, startOfDayS(from), startOfDayS(addDays(today, 2))))
    .filter((s) => { const d = parisDay(s.start_ts * 1000); return d >= from && d <= today; });
  return { from, rows };
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k) ?? [];
    list.push(r);
    m.set(k, list);
  }
  return m;
}

function bestSetLabel(sets: SetRow[]): string {
  const work = sets.filter(isWork);
  if (!work.length) return "-";
  // Meilleur 1RM estimé ; à défaut (séries > 10 reps), la plus lourde, puis la plus longue.
  const score = (s: SetRow) => [e1rm(s.weight_kg!, s.reps!) ?? 0, s.weight_kg!, s.reps!];
  const best = work.reduce((a, b) => {
    const [x, y] = [score(a), score(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i >= 0 && y[i]! > x[i]! ? b : a;
  });
  return `${fmt(best.weight_kg, 1)} kg × ${best.reps}`;
}

export async function workoutsReport(db: D1Database, today: string, days: number, date?: string): Promise<string> {
  if (date) return workoutDetail(db, date);
  const { from, rows } = await setsInWindow(db, today, days);
  if (!rows.length) return `Aucune séance de musculation enregistrée sur ${days} j (jusqu'au ${today}). L'app Muscu synchronise à chaque fin de séance.`;

  const sessions = [...groupBy(rows, (r) => r.workout_id).values()];
  const sessionRows = [...sessions].reverse().map((sets) => {
    const w = sets[0]!;
    const work = sets.filter(isWork);
    const volume = work.reduce((t, s) => t + s.weight_kg! * s.reps!, 0);
    const dur = w.end_ts ? `${Math.round((w.end_ts - w.start_ts) / 60)} min` : "n/d";
    const exercises = [...new Set(sets.map((s) => s.exercise))];
    return [`${parisDay(w.start_ts * 1000)} ${timeFmt.format(new Date(w.start_ts * 1000))}`, w.workout_name || "-", dur, String(work.length), `${fmt(volume)} kg`, exercises.slice(0, 5).join(", ") + (exercises.length > 5 ? "…" : "")];
  });

  // Séries de travail par muscle et par semaine : l'indicateur d'hypertrophie le plus simple (cible usuelle 10-20/sem).
  const weeks = [...new Set(rows.map((r) => mondayOf(parisDay(r.start_ts * 1000))))].sort();
  const muscles = [...new Set(rows.filter(isWork).map((r) => r.muscle))].sort();
  const count = new Map<string, number>();
  for (const r of rows.filter(isWork)) {
    const k = `${r.muscle}|${mondayOf(parisDay(r.start_ts * 1000))}`;
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const muscleRows = muscles.map((m) => [m, ...weeks.map((w) => String(count.get(`${m}|${w}`) ?? 0))]);

  return [
    `# Musculation (${days} j, du ${from} au ${today})`,
    `${sessions.length} séances, ${rows.filter(isWork).length} séries de travail (échauffements exclus).`,
    table(["Début (Paris)", "Séance", "Durée", "Séries", "Volume", "Exercices"], sessionRows),
    "Séries de travail par muscle et par semaine (semaine du lundi) :",
    table(["Muscle", ...weeks], muscleRows),
    "Détail d'une séance : rappeler `workouts` avec `date`.",
  ].join("\n\n");
}

async function workoutDetail(db: D1Database, date: string): Promise<string> {
  const rows = (await getSets(db, startOfDayS(date), startOfDayS(addDays(date, 2)))).filter((s) => parisDay(s.start_ts * 1000) === date);
  if (!rows.length) return `Aucune séance le ${date}.`;
  const out: string[] = [`# Séances du ${date}`];
  for (const sets of groupBy(rows, (r) => r.workout_id).values()) {
    const w = sets[0]!;
    const dur = w.end_ts ? `, ${Math.round((w.end_ts - w.start_ts) / 60)} min` : "";
    out.push(`## ${w.workout_name || "Séance"} (${timeFmt.format(new Date(w.start_ts * 1000))}${dur})`);
    for (const [exercise, exSets] of groupBy(sets, (s) => s.exercise)) {
      const list = exSets.map((s) => `${s.kind === "warmup" ? "é:" : s.kind === "drop" ? "d:" : s.kind === "failure" ? "f:" : ""}${fmt(s.weight_kg, 1)}×${s.reps ?? "?"}${s.rpe !== null ? ` R${Math.max(0, Math.round(10 - s.rpe))}` : ""}`);
      const note = exSets[0]!.notes.trim();
      out.push(`- ${exercise} : ${list.join(", ")}${note ? ` (note : ${note})` : ""}`);
    }
  }
  out.push("Préfixes : é = échauffement, d = dégressive, f = échec. R2 = 2 répétitions en réserve.");
  return out.join("\n");
}

/** Écart en % entre la moyenne de la 2e moitié et celle de la 1re (élément du milieu exclu si impair). */
function halfTrend(values: number[]): string {
  const h = Math.floor(values.length / 2);
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
  const [a, b] = [mean(values.slice(0, h)), mean(values.slice(-h))];
  return `${b >= a ? "+" : ""}${fmt(((b - a) / a) * 100, 1)} %`;
}

export async function strengthProgress(db: D1Database, today: string, days: number, exercise?: string): Promise<string> {
  const { from, rows } = await setsInWindow(db, today, days);
  const work = rows.filter(isWork);
  if (!work.length) return `Aucune série de travail sur ${days} j (jusqu'au ${today}).`;

  if (exercise) {
    const needle = exercise.toLowerCase();
    const match = work.filter((s) => s.exercise.toLowerCase().includes(needle));
    if (!match.length) {
      const names = [...new Set(work.map((s) => s.exercise))].sort();
      return `Aucun exercice ne contient « ${exercise} ». Exercices sur la période : ${names.join(", ")}.`;
    }
    const out: string[] = [`# Progression : ${exercise} (${days} j)`];
    for (const [name, sets] of groupBy(match, (s) => s.exercise)) {
      const perSession = [...groupBy(sets, (s) => s.workout_id).values()].map((ss) => {
        const best = Math.max(...ss.map((s) => e1rm(s.weight_kg!, s.reps!) ?? 0));
        const vol = ss.reduce((t, s) => t + s.weight_kg! * s.reps!, 0);
        return [parisDay(ss[0]!.start_ts * 1000), bestSetLabel(ss), best ? `${fmt(best, 1)} kg` : "n/d", String(ss.length), `${fmt(vol)} kg`];
      });
      out.push(`## ${name}`, table(["Jour", "Meilleure série", "1RM estimé", "Séries", "Volume"], perSession));
    }
    out.push("1RM estimé = Epley, séries de 1 à 10 reps seulement.");
    return out.join("\n\n");
  }

  // Vue d'ensemble : par exercice, record de charge, meilleur 1RM estimé, et tendance.
  const summary = [...groupBy(work, (s) => s.exercise)].map(([name, sets]) => {
    const best = (list: SetRow[]) => Math.max(0, ...list.map((s) => e1rm(s.weight_kg!, s.reps!) ?? 0));
    const sessionSets = [...groupBy(sets, (s) => s.workout_id).values()];
    const oneRms = sessionSets.map(best).filter((v) => v > 0);
    // Repli sans 1RM sur toutes les séances, même règle que l'app (training_stats.dart, strengthSeries) : charge
    // équivalente à N reps, chaque série ramenée à N reps par Epley, N = plus petit nombre de reps de la série la plus
    // lourde sur les 6 dernières séances, au moins 11. Gains de reps et gains de charge comptent tous deux.
    const loaded = sessionSets.map((ss) => ss.filter((s) => s.kind !== "drop" && s.weight_kg! > 0)).filter((ss) => ss.length);
    const topReps = (ss: SetRow[]) => {
      const top = Math.max(...ss.map((s) => s.weight_kg!));
      return Math.max(...ss.filter((s) => s.weight_kg === top).map((s) => s.reps!));
    };
    const minReps = loaded.length ? Math.max(11, Math.min(...loaded.slice(-6).map(topReps))) : 11;
    const loads = loaded.map((ss) => Math.max(...ss.map((s) => equivalentLoad(s.weight_kg!, s.reps!, minReps))));
    // Tendance sur les séances de l'exercice, pas sur le calendrier (sinon n/d dès que l'historique commence
    // après le milieu de la fenêtre). Repli sur la charge max par séance dès qu'une séance n'a pas de 1RM (séries
    // > 10 reps) : comparer les seules séances avec 1RM ignorerait les autres et fausserait le sens de la tendance.
    const allOneRm = oneRms.length === sessionSets.length;
    const trend = allOneRm && oneRms.length >= 2 ? `${halfTrend(oneRms)} (1RM)` : loads.length >= 2 ? `${halfTrend(loads)} (charge éq. ${minReps} reps)` : "n/d";
    const sessions = sessionSets.length;
    const last = parisDay(sets[sets.length - 1]!.start_ts * 1000);
    return { name, sessions, row: [name, String(sessions), `${fmt(Math.max(...sets.map((s) => s.weight_kg!)), 1)} kg`, best(sets) ? `${fmt(best(sets), 1)} kg` : "n/d", trend, last] };
  }).sort((a, b) => b.sessions - a.sessions);

  return [
    `# Force (${days} j, du ${from} au ${today})`,
    table(["Exercice", "Séances", "Charge max", "1RM estimé max", "Tendance (1re → 2e moitié des séances)", "Dernière fois"], summary.map((s) => s.row)),
    "1RM estimé = Epley, séries de 1 à 10 reps. Tendance = moyenne par séance de la 2e moitié des séances contre la 1re (séance du milieu exclue si nombre impair), sur le meilleur 1RM estimé si chaque séance en a un, sinon sur la charge équivalente à N reps (Epley ramené à N = reps de la série la plus lourde, au moins 11). Détail d'un exercice : rappeler avec `exercise`.",
  ].join("\n\n");
}
