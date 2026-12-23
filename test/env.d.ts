// Optionnel : n'existe qu'en test. @cloudflare/vitest-plugin type `env` comme `Cloudflare.Env` : on y ajoute les bindings de test.
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS?: import("@cloudflare/vitest-plugin").D1Migration[];
  }
}
