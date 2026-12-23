import { RECOMPO_STABLE_KG_PER_WEEK } from "./thresholds";

export type RecompoVerdict = "recompo" | "perte mixte" | "prise de masse" | "prise de masse, surtout du gras" | "prise de gras" | "stable" | "insuffisant";

export function recompoVerdict(fatSlope: number | null, muscleSlope: number | null): RecompoVerdict {
  const t = RECOMPO_STABLE_KG_PER_WEEK;
  if (fatSlope === null || muscleSlope === null) return "insuffisant";
  if (fatSlope < -t) return muscleSlope >= -t ? "recompo" : "perte mixte";
  // Priorité par défaut : la recompo. Une prise où le gras monte plus vite que le muscle ne doit pas sonner comme un succès.
  if (fatSlope > t) return muscleSlope > t ? (muscleSlope >= fatSlope ? "prise de masse" : "prise de masse, surtout du gras") : "prise de gras";
  return "stable";
}
