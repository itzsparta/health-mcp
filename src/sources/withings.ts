import { parisDay } from "../time";
import type { TokenStore } from "./token-store";
import { SourceError, type SourceClient } from "./types";
import { morningDaily, parseMeasureGroups } from "./withings-parse";

export { morningDaily, parseMeasureGroups } from "./withings-parse";

const WBS = "https://wbsapi.withings.net";

export interface WithingsTokens { access_token: string; refresh_token: string; expires_at: number } // ms
export interface WithingsApp { clientId: string; clientSecret: string }

type Grant =
  | { grant_type: "authorization_code"; code: string; redirect_uri: string }
  | { grant_type: "refresh_token"; refresh_token: string };

export function withingsAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, scope: "user.metrics", redirect_uri: redirectUri, state });
  return `https://account.withings.com/oauth2_user/authorize2?${q}`;
}

export async function requestToken(app: WithingsApp, grant: Grant, fetchFn: typeof fetch = fetch, now: () => number = Date.now): Promise<WithingsTokens> {
  const body = new URLSearchParams({ action: "requesttoken", client_id: app.clientId, client_secret: app.clientSecret, ...grant });
  const res = await fetchFn(`${WBS}/v2/oauth2`, { method: "POST", body: body.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  const j = (await res.json()) as { status: number; body?: { access_token: string; refresh_token: string; expires_in: number } };
  if (j.status !== 0 || !j.body) throw new SourceError("auth_expired", `Withings requesttoken : status ${j.status} — repasser par /withings/start`);
  return { access_token: j.body.access_token, refresh_token: j.body.refresh_token, expires_at: now() + j.body.expires_in * 1000 };
}

export function createWithingsClient(
  app: WithingsApp,
  store: TokenStore<WithingsTokens>,
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
): SourceClient {
  async function token(): Promise<WithingsTokens> {
    const t = await store.get();
    if (!t) throw new SourceError("auth_expired", "Tokens Withings absents : ouvrir /withings/start");
    if (t.expires_at - 60_000 > now()) return t;
    const fresh = await requestToken(app, { grant_type: "refresh_token", refresh_token: t.refresh_token }, fetchFn, now);
    await store.put(fresh); // Withings invalide l'ancien refresh token : persister AVANT tout usage
    return fresh;
  }

  return {
    name: "withings",
    async fetchDays(days) {
      const t = await token();
      const start = Date.parse(`${days[0]}T00:00:00Z`) / 1000 - 86_400;
      const end = Date.parse(`${days[days.length - 1]}T23:59:59Z`) / 1000 + 86_400;
      const res = await fetchFn(`${WBS}/measure`, {
        method: "POST",
        headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          action: "getmeas", meastypes: "1,6,8,76,77,88,170", category: "1", startdate: String(start), enddate: String(end),
        }).toString(),
      });
      if (res.status === 429) throw new SourceError("rate_limited", "Withings : HTTP 429");
      if (!res.ok) throw new SourceError("error", `Withings : HTTP ${res.status}`);
      const j = (await res.json()) as { status: number };
      if (j.status === 401) throw new SourceError("auth_expired", "Withings : token invalide (401) — repasser par /withings/start");
      if (j.status === 601) throw new SourceError("rate_limited", "Withings : trop de requêtes (601)");
      if (j.status !== 0) throw new SourceError("error", `Withings getmeas : status ${j.status}`);
      const wanted = new Set(days);
      const body = parseMeasureGroups(j).filter((m) => wanted.has(parisDay(m.ts * 1000)));
      return {
        daily: morningDaily(body),
        body,
        activities: [],
        raw: [{ source: "withings", endpoint: "getmeas", day: days[days.length - 1], json: JSON.stringify(j) }],
      };
    },
  };
}
