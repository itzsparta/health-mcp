import { getProfile, setProfile } from "../store/db";

export const PROFILE_KEYS = ["goals", "height_cm", "birth_year", "target_weight_kg", "target_fat_pct", "notes"] as const;
const NUMERIC = new Set(["height_cm", "birth_year", "target_weight_kg", "target_fat_pct"]);

export async function profileReport(db: D1Database): Promise<string> {
  const p = await getProfile(db);
  return ["# Profil", ...PROFILE_KEYS.map((k) => `- ${k} : ${p[k] ?? "non renseigné"}`)].join("\n");
}

export async function updateProfile(db: D1Database, key: string, value: string): Promise<string> {
  if (!(PROFILE_KEYS as readonly string[]).includes(key)) return `Clé refusée : ${key}. Clés autorisées : ${PROFILE_KEYS.join(", ")}.`;
  const v = value.trim();
  if (NUMERIC.has(key) && !Number.isFinite(Number(v.replace(",", ".")))) return `Valeur refusée pour ${key} : un nombre est attendu.`;
  const stored = NUMERIC.has(key) ? String(Number(v.replace(",", "."))) : v;
  await setProfile(db, key, stored);
  return `Profil mis à jour : ${key} = ${stored}`;
}
