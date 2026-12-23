import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { PasswordLimiter } from "./auth/limiter";
import { HealthMCP } from "./mcp";
import { defaultHandler } from "./routes";
import { buildSources, cronDays, runSync } from "./sync";

export { HealthMCP, PasswordLimiter };

// workers-oauth-provider 1.x exige l'URL absolue de la ressource MCP (RFC 9728) et vérifie l'audience des tokens.
// Elle est déduite de l'origine de la requête : un provider par origine (workers.dev, localhost…), sans configuration.
const providers = new Map<string, OAuthProvider<Env>>();
function getProvider(origin: string): OAuthProvider<Env> {
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: HealthMCP.serve("/mcp"),
      defaultHandler: defaultHandler as unknown as ExportedHandler<Env>,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      resourceMetadata: { resource: `${origin}/mcp`, resource_name: "health-mcp" },
    });
    providers.set(origin, p);
  }
  return p;
}

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => getProvider(new URL(req.url).origin).fetch(req, env, ctx),
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const days = cronDays(controller.scheduledTime);
    if (!days) return;
    ctx.waitUntil(runSync(env.DB, buildSources(env), days, Date.now()).then((r) => console.log("sync", JSON.stringify(r))));
  },
};
