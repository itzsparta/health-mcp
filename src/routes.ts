import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { checkPassword } from "./auth/password";
import { ingestBasicFit } from "./ingest";
import { MAX_SYNC_DAYS } from "./metrics/thresholds";
import { kvStore } from "./sources/token-store";
import { requestToken, withingsAuthorizeUrl, type WithingsTokens } from "./sources/withings";
import { getSeries } from "./store/db";
import { applySync, recentWorkouts, syncSchema } from "./store/workouts";
import { buildSources, runSync } from "./sync";
import { addDays, dayDiff, dayRange, parisDay } from "./time";

type RouteEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui;max-width:420px;margin:15vh auto;padding:0 16px}input,button{font-size:1rem;padding:.6rem;width:100%;box-sizing:border-box;margin-top:.5rem}</style></head>
<body><h1>${title}</h1>${body}</body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );

const passwordForm = (action: string, hidden = "", error = "") =>
  `${error ? `<p style="color:#b00">${error}</p>` : ""}<form method="post" action="${action}">${hidden}
<input type="password" name="password" placeholder="Mot de passe" autofocus required><button>Valider</button></form>`;

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

/** Seuls les clients Claude (et localhost pour les tests) peuvent recevoir un code d'autorisation. */
const ALLOWED_REDIRECT_HOSTS = new Set(["claude.ai", "claude.com", "localhost", "127.0.0.1"]);
function allowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    return ALLOWED_REDIRECT_HOSTS.has(u.hostname) && (u.protocol === "https:" || local);
  } catch {
    return false;
  }
}
const badRedirect = () => page("Requête refusée", "<p>Application cliente non autorisée.</p>", 400);

async function authorize(req: Request, env: RouteEnv): Promise<Response> {
  if (req.method === "GET") {
    const info = await env.OAUTH_PROVIDER.parseAuthRequest(req);
    if (!info.clientId) return page("Requête invalide", "<p>Paramètres OAuth manquants.</p>", 400);
    if (!allowedRedirect(info.redirectUri)) return badRedirect();
    return page("health-mcp", passwordForm("/authorize", `<input type="hidden" name="state" value="${b64(JSON.stringify(info))}">`));
  }
  const form = await req.formData();
  const rawState = String(form.get("state") ?? "");
  const state = /^[A-Za-z0-9+/=]*$/.test(rawState) ? rawState : "";
  if (!(await checkPassword(String(form.get("password") ?? ""), env.MCP_PASSWORD))) {
    return page("health-mcp", passwordForm("/authorize", `<input type="hidden" name="state" value="${state}">`, "Mot de passe incorrect."), 401);
  }
  let info: AuthRequest;
  try {
    info = JSON.parse(unb64(state)) as AuthRequest;
  } catch {
    return page("Requête invalide", "<p>State invalide.</p>", 400);
  }
  if (!allowedRedirect(info.redirectUri)) return badRedirect();
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: info, userId: "owner", metadata: {}, scope: info.scope, props: { user: "owner" },
  });
  return Response.redirect(redirectTo, 302);
}

async function withingsStart(req: Request, env: RouteEnv): Promise<Response> {
  if (req.method === "GET") return page("Connecter Withings", passwordForm("/withings/start"));
  const form = await req.formData();
  if (!(await checkPassword(String(form.get("password") ?? ""), env.MCP_PASSWORD))) {
    return page("Connecter Withings", passwordForm("/withings/start", "", "Mot de passe incorrect."), 401);
  }
  const state = crypto.randomUUID();
  await env.TOKENS.put(`withings_state:${state}`, "1", { expirationTtl: 600 });
  return Response.redirect(withingsAuthorizeUrl(env.WITHINGS_CLIENT_ID, new URL("/withings/callback", req.url).toString(), state), 302);
}

async function withingsCallback(req: Request, env: RouteEnv): Promise<Response> {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (!state && !code) return page("health-mcp", "<p>Callback Withings opérationnelle.</p>");
  if (!state || !code || !(await env.TOKENS.get(`withings_state:${state}`))) return page("Erreur", "<p>State invalide ou expiré.</p>", 400);
  await env.TOKENS.delete(`withings_state:${state}`);
  const tokens = await requestToken(
    { clientId: env.WITHINGS_CLIENT_ID, clientSecret: env.WITHINGS_CLIENT_SECRET },
    { grant_type: "authorization_code", code, redirect_uri: new URL("/withings/callback", req.url).toString() },
  );
  await kvStore<WithingsTokens>(env.TOKENS, "withings_tokens").put(tokens);
  return page("Withings connecté", "<p>Tu peux fermer cette page.</p>");
}

async function adminSync(req: Request, env: RouteEnv): Promise<Response> {
  const auth = req.headers.get("Authorization") ?? "";
  if (req.method !== "POST" || !(await checkPassword(auth.replace(/^Bearer /, ""), env.MCP_PASSWORD))) {
    return new Response("unauthorized", { status: 401 });
  }
  const { end, days } = (await req.json().catch(() => ({}))) as { end?: string; days?: number };
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end) || !Number.isInteger(days) || days! < 1 || days! > MAX_SYNC_DAYS) {
    return new Response(`body attendu : {"end":"YYYY-MM-DD","days":1..${MAX_SYNC_DAYS}}`, { status: 400 });
  }
  const reports = await runSync(env.DB, buildSources(env), dayRange(addDays(end, -(days! - 1)), end), Date.now());
  return Response.json(reports);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function adminIngestBasicFit(req: Request, env: RouteEnv): Promise<Response> {
  const auth = req.headers.get("Authorization") ?? "";
  if (req.method !== "POST" || !(await checkPassword(auth.replace(/^Bearer /, ""), env.MCP_PASSWORD))) {
    return new Response("unauthorized", { status: 401 });
  }
  const { from, to, feed } = (await req.json().catch(() => ({}))) as { from?: string; to?: string; feed?: unknown };
  if (!from || !to || !DAY_RE.test(from) || !DAY_RE.test(to) || from > to || dayDiff(from, to) > 365 || typeof feed !== "object" || feed === null) {
    return new Response('body attendu : {"from":"YYYY-MM-DD","to":"YYYY-MM-DD","feed":{...}} (365 jours maximum)', { status: 400 });
  }
  return Response.json(await ingestBasicFit(env.DB, { from, to, feed }, Math.floor(Date.now() / 1000)));
}

async function bearerIs(req: Request, expected: string | undefined): Promise<boolean> {
  const auth = req.headers.get("Authorization") ?? "";
  return auth.startsWith("Bearer ") && (await checkPassword(auth.slice(7), expected ?? ""));
}

const MAX_SYNC_BYTES = 5_000_000;

/** Séries santé exposées à l'app Muscu (onglet Stats) : composition corporelle et visites en salle. */
export const APP_HEALTH_METRICS = ["weight_kg", "muscle_mass_kg", "fat_pct", "gym_visits"] as const;

/** Fenêtre de [days] jours (7 à 730, 120 par défaut) finissant à [today]. */
export async function appHealth(db: D1Database, today: string, days: number) {
  const n = Math.min(Math.max(Math.trunc(days) || 120, 7), 730);
  const from = addDays(today, 1 - n);
  return { from, to: today, series: await getSeries(db, [...APP_HEALTH_METRICS], from, today) };
}

async function apiV1(req: Request, env: RouteEnv, pathname: string): Promise<Response> {
  // API de l'app Muscu : jeton APP_TOKEN, distinct du mot de passe MCP (il vit sur le téléphone).
  // WIDGET_TOKEN (widget de bureau) ne donne accès qu'à la lecture de /api/v1/recent.
  const recent = pathname === "/api/v1/recent" && req.method === "GET";
  if (!(await bearerIs(req, env.APP_TOKEN)) && !(recent && (await bearerIs(req, env.WIDGET_TOKEN)))) {
    return new Response("unauthorized", { status: 401 });
  }
  if (pathname === "/api/v1/ping" && req.method === "GET") return Response.json({ ok: true, now: Date.now() });
  if (pathname === "/api/v1/sync" && req.method === "POST") {
    if (Number(req.headers.get("Content-Length") ?? 0) > MAX_SYNC_BYTES) return new Response("payload too large", { status: 413 });
    const raw = await req.text();
    if (raw.length > MAX_SYNC_BYTES) return new Response("payload too large", { status: 413 });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return new Response("JSON invalide", { status: 400 });
    }
    const parsed = syncSchema.safeParse(body);
    if (!parsed.success) return Response.json({ error: "corps invalide", issues: parsed.error.issues.slice(0, 5) }, { status: 400 });
    return Response.json(await applySync(env.DB, parsed.data, Date.now()));
  }
  if (pathname === "/api/v1/health" && req.method === "GET") {
    const days = Number(new URL(req.url).searchParams.get("days") ?? 120);
    return Response.json(await appHealth(env.DB, parisDay(Date.now()), days));
  }
  if (recent) {
    // Widget de bureau : dernières séances, assez pour compter la semaine en cours.
    return Response.json({ workouts: await recentWorkouts(env.DB, 10) });
  }
  return new Response("not found", { status: 404 });
}

/** Clé de limite : l'IPv4 entière, ou le préfixe /64 en IPv6 (un abonné y change d'adresse à volonté). */
export function limitKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const groups = head.split(":");
  if (tail !== undefined) while (groups.length < 4) groups.push("0");
  return groups.slice(0, 4).join(":");
}

/** Routes qui vérifient MCP_PASSWORD : compter chaque essai avant la vérification, réussi ou non. */
const PASSWORD_ROUTES = new Set(["/authorize", "/withings/start", "/admin/sync", "/admin/ingest/basicfit"]);
async function tooManyAttempts(req: Request, env: RouteEnv, pathname: string): Promise<boolean> {
  if (req.method !== "POST" || !PASSWORD_ROUTES.has(pathname)) return false;
  const ip = req.headers.get("CF-Connecting-IP"); // toujours posé par Cloudflare ; absent seulement en local
  return ip !== null && !(await env.PASSWORD_LIMIT.get(env.PASSWORD_LIMIT.idFromName(limitKey(ip))).allow());
}

export const defaultHandler = {
  async fetch(req: Request, env: RouteEnv): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (await tooManyAttempts(req, env, pathname)) {
      return new Response("Trop d'essais, réessaie dans une minute.", { status: 429, headers: { "Retry-After": "60", "Content-Type": "text/plain; charset=utf-8" } });
    }
    if (pathname === "/authorize") return authorize(req, env);
    if (pathname === "/withings/start") return withingsStart(req, env);
    if (pathname === "/withings/callback") return withingsCallback(req, env);
    if (pathname === "/admin/sync") return adminSync(req, env);
    if (pathname === "/admin/ingest/basicfit") return adminIngestBasicFit(req, env);
    if (pathname.startsWith("/api/v1/")) return apiV1(req, env, pathname);
    return new Response("not found", { status: 404 });
  },
};
