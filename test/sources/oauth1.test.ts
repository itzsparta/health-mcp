import { describe, expect, it } from "vitest";
import { oauth1Header, pct } from "../../src/sources/oauth1";

describe("oauth1", () => {
  it("pct encode selon RFC 3986", () => {
    expect(pct("Ladies + Gentlemen")).toBe("Ladies%20%2B%20Gentlemen");
    expect(pct("An encoded string!")).toBe("An%20encoded%20string%21");
    expect(pct("*'()")).toBe("%2A%27%28%29");
  });

  it("reproduit le vecteur de test de signature HMAC-SHA1 de Twitter", async () => {
    const header = await oauth1Header({
      method: "POST",
      url: "https://api.twitter.com/1.1/statuses/update.json?include_entities=true",
      consumerKey: "xvz1evFS4wEEPTGEFPHBog",
      consumerSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw",
      token: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb",
      tokenSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE",
      body: { status: "Hello Ladies + Gentlemen, a signed OAuth request!" },
      nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg",
      timestamp: "1318622958",
    });
    const sig = decodeURIComponent(/oauth_signature="([^"]+)"/.exec(header)![1]);
    expect(sig).toBe("hCtSmYh+iHYCEqBWrE7C7hYmtUk=");
    expect(header.startsWith("OAuth ")).toBe(true);
    expect(header).not.toContain("status="); // le corps signe mais ne va pas dans l'en-tête
  });
});
