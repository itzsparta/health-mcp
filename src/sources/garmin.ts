import { oauth1Header } from "./oauth1";
import {
  parseActivities, parseDailySummary, parseHrv, parseMaxMet, parseSleep, parseSpo2, parseTrainingStatus,
} from "./garmin-parse";
import type { TokenStore } from "./token-store";
import { emptyResult, SourceError, type DailyRow, type SourceClient } from "./types";

const API = "https://connectapi.garmin.com";
const UA = "com.garmin.android.apps.connectmobile";

export interface GarminTokens {
  consumer: { key: string; secret: string };
  oauth1: { token: string; secret: string; mfa_token?: string | null };
  oauth2: { access_token: string; expires_at: number }; // ms
  display_name?: string;
}

function httpError(status: number, what: string): SourceError {
  if (status === 401) return new SourceError("auth_expired", `Garmin ${what} : 401 — relancer scripts/garmin_login.py`);
  if (status === 403 || status === 429) return new SourceError("rate_limited", `Garmin ${what} : ${status}`);
  return new SourceError("error", `Garmin ${what} : HTTP ${status}`);
}

async function exchangeOAuth2(t: GarminTokens, fetchFn: typeof fetch, now: () => number): Promise<GarminTokens["oauth2"]> {
  const url = `${API}/oauth-service/oauth/exchange/user/2.0`;
  const body: Record<string, string> = t.oauth1.mfa_token ? { mfa_token: t.oauth1.mfa_token } : {};
  const auth = await oauth1Header({
    method: "POST", url, consumerKey: t.consumer.key, consumerSecret: t.consumer.secret,
    token: t.oauth1.token, tokenSecret: t.oauth1.secret, body,
  });
  const res = await fetchFn(url, {
    method: "POST",
    headers: { Authorization: auth, "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) throw httpError(res.status, "échange OAuth2");
  const j = (await res.json()) as { access_token: string; expires_in: number };
  return { access_token: j.access_token, expires_at: now() + j.expires_in * 1000 };
}

type Parser = (day: string, j: unknown) => DailyRow[];

export function createGarminClient(
  store: TokenStore<GarminTokens>,
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
): SourceClient {
  async function get(t: GarminTokens, path: string): Promise<unknown> {
    const res = await fetchFn(API + path, { headers: { Authorization: `Bearer ${t.oauth2.access_token}`, "User-Agent": UA } });
    if (res.status === 204) return null;
    if (!res.ok) throw httpError(res.status, path.split("?")[0]);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    name: "garmin",
    async fetchDays(days) {
      let t = await store.get();
      if (!t) throw new SourceError("auth_expired", "Tokens Garmin absents : lancer scripts/garmin_login.py puis les pousser dans KV");
      if (t.oauth2.expires_at - 60_000 < now()) {
        t = { ...t, oauth2: await exchangeOAuth2(t, fetchFn, now) };
        await store.put(t);
      }
      if (!t.display_name) {
        const p = (await get(t, "/userprofile-service/socialProfile")) as { displayName?: string } | null;
        if (!p?.displayName) throw new SourceError("error", "Garmin : displayName introuvable");
        t = { ...t, display_name: p.displayName };
        await store.put(t);
      }
      const dn = encodeURIComponent(t.display_name!);
      const out = emptyResult();
      try {
        for (const day of days) {
          const calls: [string, string, Parser][] = [
            ["sleep", `/wellness-service/wellness/dailySleepData/${dn}?date=${day}&nonSleepBufferMinutes=60`, parseSleep],
            ["hrv", `/hrv-service/hrv/${day}`, parseHrv],
            ["daily_summary", `/usersummary-service/usersummary/daily/${dn}?calendarDate=${day}`, parseDailySummary],
            ["spo2", `/wellness-service/wellness/daily/spo2/${day}`, parseSpo2],
            ["training_status", `/metrics-service/metrics/trainingstatus/aggregated/${day}`, parseTrainingStatus],
            ["maxmet", `/metrics-service/metrics/maxmet/daily/${day}/${day}`, parseMaxMet],
          ];
          // Un jour n'entre dans le résultat (et donc dans un éventuel partiel) que s'il est complet.
          const dayRaw: typeof out.raw = [];
          const dayRows: DailyRow[] = [];
          for (const [endpoint, path, parse] of calls) {
            const j = await get(t, path);
            if (j === null) continue;
            dayRaw.push({ source: "garmin", endpoint, day, json: JSON.stringify(j) });
            dayRows.push(...parse(day, j));
          }
          out.raw.push(...dayRaw);
          out.daily.push(...dayRows);
        }
        const from = days[0];
        const to = days[days.length - 1];
        const acts = await get(t, `/activitylist-service/activities/search/activities?startDate=${from}&endDate=${to}&limit=100`);
        if (acts !== null) {
          out.raw.push({ source: "garmin", endpoint: "activities", day: to, json: JSON.stringify(acts) });
          out.activities.push(...parseActivities(acts));
        }
      } catch (e) {
        if (e instanceof SourceError) throw new SourceError(e.status, e.message, out);
        throw new SourceError("error", String(e), out);
      }
      return out;
    },
  };
}
