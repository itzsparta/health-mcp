import { addDays } from "../src/time";

export interface Point { day: string; value: number }

/** Série de points à partir de `start`, un jour par valeur ; `null` = jour absent. */
export function pts(start: string, values: (number | null)[]): Point[] {
  return values.flatMap((v, i) => (v === null ? [] : [{ day: addDays(start, i), value: v }]));
}

export interface FakeCall { url: string; init?: RequestInit }

/** fetch factice : la première clé contenue dans l'URL gagne. Les appels sont enregistrés dans `calls`. */
export function fakeFetch(routes: Record<string, () => Response>, calls: FakeCall[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    for (const [key, make] of Object.entries(routes)) if (url.includes(key)) return make();
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
