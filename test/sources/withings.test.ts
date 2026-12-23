import { describe, expect, it } from "vitest";
import { createWithingsClient, morningDaily, parseMeasureGroups, type WithingsTokens } from "../../src/sources/withings";
import { memoryStore } from "../../src/sources/token-store";
import { fakeFetch, json, type FakeCall } from "../helpers";

const NOW = Date.parse("2026-10-09T05:00:00Z");
const APP = { clientId: "cid", clientSecret: "csec" };
const s = (iso: string) => Date.parse(iso) / 1000;

const group = (iso: string, measures: [number, number, number][]) => ({
  date: s(iso),
  measures: measures.map(([type, value, unit]) => ({ type, value, unit })),
});

describe("parseMeasureGroups", () => {
  it("applique value × 10^unit, arrondit et calcule l'hydratation en %", () => {
    const [m] = parseMeasureGroups({
      status: 0,
      body: { measuregrps: [group("2026-10-08T05:10:00Z", [[1, 72345, -3], [6, 1820, -2], [8, 13167, -3], [76, 56200, -3], [77, 40000, -3], [88, 2900, -3], [170, 65, -1]])] },
    });
    expect(m).toEqual({
      ts: s("2026-10-08T05:10:00Z"), weight_kg: 72.345, fat_pct: 18.2, fat_kg: 13.167, muscle_kg: 56.2,
      water_pct: 55.29, bone_kg: 2.9, visceral: 6.5,
    });
  });
  it("corps vide ou status non nul → []", () => {
    expect(parseMeasureGroups({ status: 0, body: {} })).toEqual([]);
    expect(parseMeasureGroups(null)).toEqual([]);
  });
});

describe("morningDaily", () => {
  it("retient la première pesée du jour de Paris, métrique par métrique", () => {
    const base = { fat_kg: null, muscle_kg: null, water_pct: null, bone_kg: null, visceral: null };
    const rows = morningDaily([
      // 00:30 à Paris le 2026-10-09 = 22:30 UTC le 2026-10-08 → compte pour le 2026-10-09
      { ts: s("2026-10-08T22:30:00Z"), weight_kg: 71.0, fat_pct: null, ...base },
      { ts: s("2026-10-09T05:00:00Z"), weight_kg: 72.0, fat_pct: 18.0, ...base },
      { ts: s("2026-10-08T05:00:00Z"), weight_kg: 72.5, fat_pct: 18.4, ...base },
    ]);
    const get = (day: string, metric: string) => rows.find((r) => r.day === day && r.metric === metric)?.value;
    expect(get("2026-10-09", "weight_kg")).toBe(71.0);
    expect(get("2026-10-09", "fat_pct")).toBe(18.0); // la pesée de 00:30 n'avait pas de masse grasse
    expect(get("2026-10-08", "weight_kg")).toBe(72.5);
    expect(rows.every((r) => r.source === "withings")).toBe(true);
  });

  it("une pesée refaite dans les 10 min remplace la précédente", () => {
    const base = { fat_kg: null, water_pct: null, bone_kg: null, visceral: null };
    const rows = morningDaily([
      { ts: s("2026-09-15T05:27:13Z"), weight_kg: 75.1, fat_pct: 5.1, muscle_kg: 67.2, ...base },
      { ts: s("2026-09-15T05:28:23Z"), weight_kg: 75.1, fat_pct: 15.2, muscle_kg: 60.4, ...base },
      { ts: s("2026-09-15T17:00:00Z"), weight_kg: 75.8, fat_pct: 15.6, muscle_kg: 60.1, ...base },
    ]);
    const get = (metric: string) => rows.find((r) => r.day === "2026-09-15" && r.metric === metric)?.value;
    expect(get("fat_pct")).toBe(15.2);
    expect(get("muscle_mass_kg")).toBe(60.4);
    expect(get("weight_kg")).toBe(75.1); // la pesée du soir ne remplace pas celle du matin
  });
});

describe("withings client", () => {
  const tokens = (exp: number): WithingsTokens => ({ access_token: "a0", refresh_token: "r0", expires_at: exp });

  it("rafraîchit, persiste le NOUVEAU refresh token avant d'appeler getmeas", async () => {
    const store = memoryStore(tokens(NOW - 1));
    const calls: FakeCall[] = [];
    const client = createWithingsClient(APP, store, fakeFetch({
      "/v2/oauth2": () => json({ status: 0, body: { access_token: "a1", refresh_token: "r1", expires_in: 10800 } }),
      "/measure": () => json({ status: 0, body: { measuregrps: [group("2026-10-08T05:10:00Z", [[1, 72000, -3]])] } }),
    }, calls), () => NOW);
    const r = await client.fetchDays(["2026-10-08"]);
    expect(store.value).toEqual({ access_token: "a1", refresh_token: "r1", expires_at: NOW + 10_800_000 });
    expect(String(calls[0].init!.body)).toContain("refresh_token=r0");
    expect((calls[1].init!.headers as Record<string, string>).Authorization).toBe("Bearer a1");
    expect(r.daily).toEqual([{ day: "2026-10-08", metric: "weight_kg", value: 72, source: "withings" }]);
  });

  it("échec d'écriture du token → abandon sans appeler getmeas", async () => {
    const store = memoryStore(tokens(NOW - 1));
    store.put = async () => { throw new Error("KV down"); };
    const calls: FakeCall[] = [];
    const client = createWithingsClient(APP, store, fakeFetch({
      "/v2/oauth2": () => json({ status: 0, body: { access_token: "a1", refresh_token: "r1", expires_in: 10800 } }),
    }, calls), () => NOW);
    await expect(client.fetchDays(["2026-10-08"])).rejects.toThrow();
    expect(calls.some((c) => c.url.includes("/measure"))).toBe(false);
  });

  it("HTTP 200 avec status 401 dans le corps → auth_expired", async () => {
    const client = createWithingsClient(APP, memoryStore(tokens(NOW + 3_600_000)), fakeFetch({
      "/measure": () => json({ status: 401, error: "invalid_token" }),
    }), () => NOW);
    await expect(client.fetchDays(["2026-10-08"])).rejects.toMatchObject({ status: "auth_expired" });
  });

  it("refresh refusé → auth_expired", async () => {
    const client = createWithingsClient(APP, memoryStore(tokens(NOW - 1)), fakeFetch({
      "/v2/oauth2": () => json({ status: 503, error: "invalid refresh token" }),
    }), () => NOW);
    await expect(client.fetchDays(["2026-10-08"])).rejects.toMatchObject({ status: "auth_expired" });
  });

  it("status 601 → rate_limited ; pesées hors des jours demandés ignorées", async () => {
    const limited = createWithingsClient(APP, memoryStore(tokens(NOW + 3_600_000)), fakeFetch({
      "/measure": () => json({ status: 601 }),
    }), () => NOW);
    await expect(limited.fetchDays(["2026-10-08"])).rejects.toMatchObject({ status: "rate_limited" });

    const client = createWithingsClient(APP, memoryStore(tokens(NOW + 3_600_000)), fakeFetch({
      "/measure": () => json({ status: 0, body: { measuregrps: [group("2026-10-06T05:00:00Z", [[1, 70000, -3]])] } }),
    }), () => NOW);
    expect((await client.fetchDays(["2026-10-08"])).body).toEqual([]);
  });
});
