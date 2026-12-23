import type { MetricKey } from "../metrics/catalog";

export type SourceName = "garmin" | "withings" | "basicfit";

export interface DailyRow { day: string; metric: MetricKey; value: number; source: SourceName }

export interface BodyMeasure {
  ts: number; // epoch s
  weight_kg: number | null;
  fat_pct: number | null;
  fat_kg: number | null;
  muscle_kg: number | null;
  water_pct: number | null;
  bone_kg: number | null;
  visceral: number | null;
}

export interface Activity {
  id: string;
  start_ts: number; // epoch s
  type: string;
  duration_s: number | null;
  distance_m: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  calories: number | null;
  training_load: number | null;
  aerobic_te: number | null;
  anaerobic_te: number | null;
}

export interface RawRow { source: SourceName; endpoint: string; day: string; json: string }

export interface SourceResult { daily: DailyRow[]; body: BodyMeasure[]; activities: Activity[]; raw: RawRow[] }

export const emptyResult = (): SourceResult => ({ daily: [], body: [], activities: [], raw: [] });

export type SourceErrorStatus = "auth_expired" | "rate_limited" | "error";

export class SourceError extends Error {
  constructor(public status: SourceErrorStatus, message: string, public partial?: SourceResult) {
    super(message);
  }
}

export interface SourceClient {
  name: SourceName;
  /** `days` triés croissants. Lève SourceError (avec `partial` si des jours ont déjà été récupérés). */
  fetchDays(days: string[]): Promise<SourceResult>;
}
