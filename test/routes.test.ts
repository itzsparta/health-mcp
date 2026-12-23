import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { checkPassword } from "../src/auth/password";
import { limitKey } from "../src/routes";

describe("auth", () => {
  it("checkPassword", async () => {
    expect(await checkPassword("test-pass", "test-pass")).toBe(true);
    expect(await checkPassword("test-pas", "test-pass")).toBe(false);
    expect(await checkPassword("", "test-pass")).toBe(false);
  });
});

describe("limite d'essais de mot de passe", () => {
  const attempt = (path: string, ip: string, password = "faux") =>
    SELF.fetch(`https://x${path}`, { method: "POST", headers: { "CF-Connecting-IP": ip, Authorization: `Bearer ${password}` }, body: new URLSearchParams({ password }) });

  it("au-delà de 10 essais par minute → 429 sur toutes les routes, même avec le bon mot de passe ; autre IP non touchée", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await attempt("/withings/start", "203.0.113.7")).status);
    expect(statuses).toEqual([...Array(10).fill(401), 429]);
    for (const path of ["/authorize", "/admin/sync", "/admin/ingest/basicfit"]) expect((await attempt(path, "203.0.113.7", "test-pass")).status).toBe(429);
    expect((await attempt("/admin/sync", "203.0.113.8")).status).toBe(401);
    expect((await SELF.fetch("https://x/withings/start", { headers: { "CF-Connecting-IP": "203.0.113.7" } })).status).toBe(200);
  });
  it("IPv6 regroupées par /64", () => {
    expect(limitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(limitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2");
    expect(limitKey("2001:db8:1:2::1")).toBe("2001:db8:1:2");
    expect(limitKey("2001:db8::1")).toBe(limitKey("2001:db8::ffff:2"));
  });
});

describe("routes", () => {
  it("/admin/sync sans mot de passe → 401", async () => {
    const res = await SELF.fetch("https://x/admin/sync", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
  it("/admin/sync refuse plus de 5 jours", async () => {
    const res = await SELF.fetch("https://x/admin/sync", {
      method: "POST",
      headers: { Authorization: "Bearer test-pass" },
      body: JSON.stringify({ end: "2026-10-09", days: 30 }),
    });
    expect(res.status).toBe(400);
  });
  describe("/admin/ingest/basicfit", () => {
    const post = (body: unknown, auth = "Bearer test-pass") =>
      SELF.fetch("https://x/admin/ingest/basicfit", { method: "POST", headers: { Authorization: auth }, body: JSON.stringify(body) });
    const feed = { activities: { "2026-10-12": [{ type: "GYM_VISIT", startTime: "2026-10-12T19:32:51.467" }] } };

    it("sans ou avec mauvais mot de passe → 401", async () => {
      expect((await SELF.fetch("https://x/admin/ingest/basicfit", { method: "POST", body: "{}" })).status).toBe(401);
      expect((await post({ from: "2026-10-12", to: "2026-10-12", feed }, "Bearer faux")).status).toBe(401);
    });
    it("corps invalide → 400 (dates, plage inversée ou > 366 j, flux absent)", async () => {
      expect((await post({ from: "hier", to: "2026-10-12", feed })).status).toBe(400);
      expect((await post({ from: "2026-10-13", to: "2026-10-12", feed })).status).toBe(400);
      expect((await post({ from: "2024-01-01", to: "2026-10-12", feed })).status).toBe(400);
      expect((await post({ from: "2026-10-12", to: "2026-10-12" })).status).toBe(400);
    });
    it("corps valide → 200 et rapport", async () => {
      const res = await post({ from: "2026-10-12", to: "2026-10-13", feed });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ source: "basicfit", status: "ok", daysWithData: 2, visits: 1 });
    });
  });
  it("/mcp sans token OAuth → 401", async () => {
    const res = await SELF.fetch("https://x/mcp", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
  it("pages HTML : la CSP ne bloque pas les redirections vers Withings ou Claude", async () => {
    const csp = (await SELF.fetch("https://x/withings/start")).headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain("form-action");
  });
  it("/withings/callback sans paramètres (test d'URL Withings) → 200", async () => {
    expect((await SELF.fetch("https://x/withings/callback")).status).toBe(200);
  });
  it("/withings/callback avec un state inconnu → 400", async () => {
    const res = await SELF.fetch("https://x/withings/callback?code=c&state=inconnu");
    expect(res.status).toBe(400);
  });

  async function register(redirect: string): Promise<string> {
    const res = await SELF.fetch("https://x/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ redirect_uris: [redirect], token_endpoint_auth_method: "none", client_name: "t" }),
    });
    return ((await res.json()) as { client_id: string }).client_id;
  }
  const authorizeUrl = (cid: string, redirect: string) =>
    "https://x/authorize?" + new URLSearchParams({
      response_type: "code", client_id: cid, redirect_uri: redirect, code_challenge: "a".repeat(43),
      code_challenge_method: "S256", state: "s",
    });

  it("/authorize : mauvais mot de passe ne renvoie pas le state brut (XSS)", async () => {
    const res = await SELF.fetch("https://x/authorize", {
      method: "POST",
      body: new URLSearchParams({ state: '"><script>alert(1)</script>', password: "faux" }),
    });
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain("<script>alert(1)");
  });
  it("/authorize : redirection vers claude.ai acceptée", async () => {
    const redirect = "https://claude.ai/api/mcp/auth_callback";
    const res = await SELF.fetch(authorizeUrl(await register(redirect), redirect));
    expect(res.status).toBe(200);
  });
  it("/authorize : redirection vers un hôte inconnu refusée (GET et POST)", async () => {
    const redirect = "https://evil.example/cb";
    const cid = await register(redirect);
    expect((await SELF.fetch(authorizeUrl(cid, redirect))).status).toBe(400);
    const forged = btoa(JSON.stringify({ responseType: "code", clientId: cid, redirectUri: redirect, scope: [], state: "s" }));
    const res = await SELF.fetch("https://x/authorize", {
      method: "POST", body: new URLSearchParams({ state: forged, password: "test-pass" }), redirect: "manual",
    });
    expect(res.status).toBe(400);
  });
});
