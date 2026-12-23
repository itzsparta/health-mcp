import type { Direction } from "./metrics/catalog";

export function fmt(v: number | null | undefined, digits = 0, unit = ""): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/d";
  const s = (Number(v.toFixed(digits)) || 0).toFixed(digits); // || 0 : un négatif arrondi à zéro (-0) s'affiche 0
  return unit ? `${s} ${unit}` : s;
}

export function signed(v: number | null | undefined, digits = 0, unit = ""): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/d";
  return (Number(v.toFixed(digits)) > 0 ? "+" : "") + fmt(v, digits, unit);
}

export function table(headers: string[], rows: string[][]): string {
  return [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");
}

export function arrow(z: number | null, better: Direction): string {
  if (z === null || Math.abs(z) < 1) return "=";
  const up = z > 0;
  const symbol = up ? "↑" : "↓";
  if (better === "neutral") return symbol;
  return `${symbol} ${(better === "up") === up ? "✓" : "⚠"}`;
}

export function bedtime(minAfterNoon: number): string {
  const total = (Math.round(minAfterNoon) + 720) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
