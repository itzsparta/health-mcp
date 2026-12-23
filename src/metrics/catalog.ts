export type Direction = "up" | "down" | "neutral";

export interface MetricDef {
  label: string;
  unit: string;
  better: Direction;
  source: "garmin" | "withings" | "basicfit";
  digits: number;
}

export const CATALOG = {
  sleep_total_min: { label: "Sommeil total", unit: "min", better: "up", source: "garmin", digits: 0 },
  sleep_deep_min: { label: "Sommeil profond", unit: "min", better: "up", source: "garmin", digits: 0 },
  sleep_rem_min: { label: "Sommeil paradoxal", unit: "min", better: "up", source: "garmin", digits: 0 },
  sleep_awake_min: { label: "Éveils nocturnes", unit: "min", better: "down", source: "garmin", digits: 0 },
  sleep_score: { label: "Score sommeil", unit: "/100", better: "up", source: "garmin", digits: 0 },
  sleep_start_min: { label: "Coucher (min après midi)", unit: "min", better: "neutral", source: "garmin", digits: 0 },
  hrv_night_avg: { label: "HRV nuit", unit: "ms", better: "up", source: "garmin", digits: 0 },
  hrv_status: { label: "Statut HRV (0 faible – 3 équilibré)", unit: "", better: "up", source: "garmin", digits: 0 },
  rhr: { label: "FC repos", unit: "bpm", better: "down", source: "garmin", digits: 0 },
  body_battery_max: { label: "Body Battery max", unit: "", better: "up", source: "garmin", digits: 0 },
  body_battery_min: { label: "Body Battery min", unit: "", better: "up", source: "garmin", digits: 0 },
  stress_avg: { label: "Stress moyen", unit: "", better: "down", source: "garmin", digits: 0 },
  steps: { label: "Pas", unit: "", better: "up", source: "garmin", digits: 0 },
  intensity_min: { label: "Minutes d'intensité", unit: "min", better: "up", source: "garmin", digits: 0 },
  spo2_avg: { label: "SpO2 moyenne", unit: "%", better: "up", source: "garmin", digits: 0 },
  vo2max: { label: "VO2 max", unit: "ml/kg/min", better: "up", source: "garmin", digits: 1 },
  training_load_acute: { label: "Charge aiguë (Garmin)", unit: "", better: "neutral", source: "garmin", digits: 0 },
  training_load_chronic: { label: "Charge chronique (Garmin)", unit: "", better: "neutral", source: "garmin", digits: 0 },
  weight_kg: { label: "Poids", unit: "kg", better: "neutral", source: "withings", digits: 1 },
  fat_pct: { label: "Masse grasse", unit: "%", better: "down", source: "withings", digits: 1 },
  fat_mass_kg: { label: "Masse grasse", unit: "kg", better: "down", source: "withings", digits: 1 },
  muscle_mass_kg: { label: "Masse musculaire", unit: "kg", better: "up", source: "withings", digits: 1 },
  water_pct: { label: "Hydratation", unit: "%", better: "neutral", source: "withings", digits: 1 },
  bone_kg: { label: "Masse osseuse", unit: "kg", better: "neutral", source: "withings", digits: 2 },
  visceral_fat: { label: "Graisse viscérale", unit: "", better: "down", source: "withings", digits: 1 },
  gym_visits: { label: "Visites en salle", unit: "", better: "up", source: "basicfit", digits: 0 },
} as const satisfies Record<string, MetricDef>;

export type MetricKey = keyof typeof CATALOG;

export function isMetricKey(k: string): k is MetricKey {
  return Object.prototype.hasOwnProperty.call(CATALOG, k);
}
