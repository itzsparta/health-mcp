import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";

// @cloudflare/vitest-plugin n'isole le stockage que par fichier : on repart d'une base neuve à chaque test.
beforeEach(async () => {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  ).all<{ name: string }>();
  if (results.length) await env.DB.batch(results.map((t) => env.DB.prepare(`DROP TABLE "${t.name}"`)));
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS!);
});
