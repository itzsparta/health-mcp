export function pct(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

export interface OAuth1Params {
  method: string;
  url: string;
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
  /** Paramètres d'un corps application/x-www-form-urlencoded : inclus dans la signature. */
  body?: Record<string, string>;
  nonce?: string;
  timestamp?: string;
}

export async function oauth1Header(p: OAuth1Params): Promise<string> {
  const oauth: Record<string, string> = {
    oauth_consumer_key: p.consumerKey,
    oauth_nonce: p.nonce ?? crypto.randomUUID().replace(/-/g, ""),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: p.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_version: "1.0",
  };
  if (p.token) oauth.oauth_token = p.token;

  const u = new URL(p.url);
  const normalized = [...u.searchParams.entries(), ...Object.entries(p.body ?? {}), ...Object.entries(oauth)]
    .map(([k, v]) => [pct(k), pct(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const base = [p.method.toUpperCase(), pct(`${u.protocol}//${u.host}${u.pathname}`), pct(normalized)].join("&");
  const signingKey = `${pct(p.consumerSecret)}&${pct(p.tokenSecret ?? "")}`;

  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(signingKey), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(base));
  oauth.oauth_signature = btoa(String.fromCharCode(...new Uint8Array(sig)));

  return "OAuth " + Object.entries(oauth).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(", ");
}
