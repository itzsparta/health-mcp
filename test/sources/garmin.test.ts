import { describe, expect, it } from "vitest";
import { createGarminClient, type GarminTokens } from "../../src/sources/garmin";
import { memoryStore } from "../../src/sources/token-store";
import { SourceError } from "../../src/sources/types";
import { fakeFetch, json, type FakeCall } from "../helpers";

const NOW = Date.parse("2026-10-09T05:00:00Z");
const tokens = (expiresAt: number): GarminTokens => ({
  consumer: { key: "ck", secret: "cs" },
  oauth1: { token: "t1", secret: "s1", mfa_token: null },
  oauth2: { access_token: "old", expires_at: expiresAt },
  display_name: "demo",
});
const okRoutes = {
  "/hrv-service/": () => json({ hrvSummary: { lastNightAvg: 60, status: "BALANCED" } }),
  "/dailySleepData/": () => json({ dailySleepDTO: { sleepTimeSeconds: 27000 } }),
  "/usersummary-service/": () => json({ totalSteps: 8000, restingHeartRate: 50 }),
  "/spo2/": () => new Response(null, { status: 204 }),
  "/trainingstatus/": () => json({}),
  "/maxmet/": () => json([]),
  "/activitylist-service/": () => json([]),
};

describe("garmin client", () => {
  it("rafraîchit l'OAuth2 expiré via OAuth1 et le persiste", async () => {
    const store = memoryStore(tokens(NOW - 1000));
    const calls: FakeCall[] = [];
    const client = createGarminClient(store, fakeFetch({
      "/oauth-service/oauth/exchange/user/2.0": () => json({ access_token: "new", expires_in: 3600 }),
      ...okRoutes,
    }, calls), () => NOW);
    const r = await client.fetchDays(["2026-10-08"]);
    expect(store.value!.oauth2).toEqual({ access_token: "new", expires_at: NOW + 3_600_000 });
    expect(calls[0].url).toContain("/exchange/user/2.0");
    expect((calls[0].init!.headers as Record<string, string>).Authorization).toMatch(/^OAuth /);
    expect((calls[1].init!.headers as Record<string, string>).Authorization).toBe("Bearer new");
    expect(r.daily.find((d) => d.metric === "hrv_night_avg")?.value).toBe(60);
    expect(r.raw.map((x) => x.endpoint)).not.toContain("spo2"); // 204 = pas de donnée
  });

  it("n'échange pas si le token est valide", async () => {
    const calls: FakeCall[] = [];
    await createGarminClient(memoryStore(tokens(NOW + 3_600_000)), fakeFetch(okRoutes, calls), () => NOW).fetchDays(["2026-10-08"]);
    expect(calls.some((c) => c.url.includes("/exchange/"))).toBe(false);
  });

  it("échange refusé (401) → auth_expired", async () => {
    const client = createGarminClient(memoryStore(tokens(NOW - 1)), fakeFetch({
      "/exchange/": () => new Response("", { status: 401 }),
    }), () => NOW);
    await expect(client.fetchDays(["2026-10-08"])).rejects.toMatchObject({ status: "auth_expired" });
  });

  it("tokens absents → auth_expired avec consigne", async () => {
    const client = createGarminClient(memoryStore<GarminTokens>(null), fakeFetch({}), () => NOW);
    await expect(client.fetchDays(["2026-10-08"])).rejects.toThrow(/garmin_login\.py/);
  });

  it("429 au 2e jour → rate_limited avec les données du 1er jour en partiel", async () => {
    let hrvCalls = 0;
    const client = createGarminClient(memoryStore(tokens(NOW + 3_600_000)), fakeFetch({
      ...okRoutes,
      "/hrv-service/": () => (++hrvCalls === 1 ? json({ hrvSummary: { lastNightAvg: 60 } }) : new Response("", { status: 429 })),
    }), () => NOW);
    const err = await client.fetchDays(["2026-10-07", "2026-10-08"]).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.status).toBe("rate_limited");
    expect(err.partial.daily.every((r: { day: string }) => r.day === "2026-10-07")).toBe(true);
    expect(err.partial.daily.length).toBeGreaterThan(0);
  });
});
