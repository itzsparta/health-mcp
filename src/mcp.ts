import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { z } from "zod";
import { INSTRUCTIONS, WEEKLY_REVIEW } from "./instructions";
import { buildSources } from "./sync";
import { parisDay } from "./time";
import { bodyComposition } from "./tools/body";
import { dailyBriefing } from "./tools/briefing";
import { healthFlagsReport } from "./tools/flags";
import { gymVisits } from "./tools/gym";
import { PROFILE_KEYS, profileReport, updateProfile } from "./tools/profile";
import { metricSeries } from "./tools/series";
import { sleepRecovery } from "./tools/sleep";
import { dataStatus, syncNow } from "./tools/status";
import { trainingLoad } from "./tools/training";
import { strengthProgress, workoutsReport } from "./tools/workouts";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "format YYYY-MM-DD");

export class HealthMCP extends McpAgent<Env> {
  server = new McpServer({ name: "health-mcp", version: "1.0.0" }, { instructions: INSTRUCTIONS });

  async init() {
    const db = this.env.DB;
    const today = () => parisDay(Date.now());

    this.server.registerTool("daily_briefing", {
      description: "Point d'entrée : nuit passée, veille et dernière pesée comparées aux baselines 28 j, signaux actifs, fraîcheur des données.",
      inputSchema: { date: day.optional().describe("Jour évalué, défaut aujourd'hui (Paris)") },
    }, async ({ date }) => text(await dailyBriefing(db, date ?? today())));

    this.server.registerTool("body_composition", {
      description: "Poids, masse grasse et masse musculaire lissés, pentes, verdict recompo, écart aux cibles.",
      inputSchema: { days: z.number().int().min(14).max(365).default(90) },
    }, async ({ days }) => text(await bodyComposition(db, today(), days)));

    this.server.registerTool("sleep_recovery", {
      description: "Sommeil nuit par nuit, régularité du coucher, HRV contre baseline, tendance FC repos et Body Battery.",
      inputSchema: { days: z.number().int().min(3).max(60).default(14) },
    }, async ({ days }) => text(await sleepRecovery(db, today(), days)));

    this.server.registerTool("training_load", {
      description: "Activités, ratio de charge aiguë/chronique (ACWR), minutes d'intensité, VO2 max.",
      inputSchema: { days: z.number().int().min(7).max(90).default(28) },
    }, async ({ days }) => text(await trainingLoad(db, today(), days)));

    this.server.registerTool("gym_visits", {
      description: "Séances en salle (Basic-Fit) : nombre par semaine et liste des check-ins récents.",
      inputSchema: { days: z.number().int().min(7).max(180).default(28) },
    }, async ({ days }) => text(await gymVisits(db, today(), days)));

    this.server.registerTool("workouts", {
      description: "Carnet de musculation (app Muscu) : séances, durée, volume, séries de travail par muscle et par semaine. Avec `date`, détail série par série de ce jour.",
      inputSchema: {
        days: z.number().int().min(7).max(365).default(28),
        date: day.optional().describe("Jour à détailler (Paris)"),
      },
    }, async ({ days, date }) => text(await workoutsReport(db, today(), days, date)));

    this.server.registerTool("strength_progress", {
      description: "Force par exercice : charge max, 1RM estimé (Epley), tendance sur la période. Avec `exercise` (sous-chaîne du nom), historique séance par séance.",
      inputSchema: {
        days: z.number().int().min(14).max(730).default(180),
        exercise: z.string().min(2).max(60).optional(),
      },
    }, async ({ days, exercise }) => text(await strengthProgress(db, today(), days, exercise)));

    this.server.registerTool("health_flags", {
      description: "Signaux santé générale actifs et récents (FC repos, SpO2, HRV, poids, régularité du coucher) avec les valeurs déclenchantes.",
      inputSchema: { days: z.number().int().min(7).max(90).default(30) },
    }, async ({ days }) => text(await healthFlagsReport(db, today(), days)));

    this.server.registerTool("get_metric_series", {
      description: "Séries brutes par jour ou par semaine pour les questions hors synthèses.",
      inputSchema: {
        metrics: z.array(z.string()).min(1).max(8),
        from: day,
        to: day,
        agg: z.enum(["day", "week"]).default("day"),
      },
    }, async ({ metrics, from, to, agg }) => text(await metricSeries(db, metrics, from, to, agg)));

    this.server.registerTool("get_profile", { description: "Objectifs ordonnés, cibles, taille, année de naissance.", inputSchema: {} },
      async () => text(await profileReport(db)));

    this.server.registerTool("update_profile", {
      description: `Modifie le profil. Clés autorisées : ${PROFILE_KEYS.join(", ")}.`,
      inputSchema: { key: z.string(), value: z.string() },
    }, async ({ key, value }) => text(await updateProfile(db, key, value)));

    this.server.registerTool("data_status", { description: "Dernière synchro par source, jours manquants, erreurs en cours.", inputSchema: {} },
      async () => text(await dataStatus(db, today())));

    this.server.registerTool("sync_now", {
      description: "Synchronise maintenant (au plus une fois toutes les 15 min, 5 jours maximum).",
      inputSchema: { days: z.number().int().min(1).max(5).default(1) },
    }, async ({ days }) => text(await syncNow(db, buildSources(this.env), today(), days, Date.now())));

    this.server.registerPrompt("weekly_review", { description: "Bilan hebdomadaire structuré selon les objectifs." },
      () => ({ messages: [{ role: "user", content: { type: "text", text: WEEKLY_REVIEW } }] }));
  }
}
