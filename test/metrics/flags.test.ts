import { describe, expect, it } from "vitest";
import { healthFlags } from "../../src/metrics/flags";
import { pts } from "../helpers";

const DAY = "2026-10-09";
// Fenêtre de référence [day-34, day-7] = 2026-09-05 .. 2026-10-02 ; récent = 2026-10-03 .. 2026-10-09
const ids = (f: ReturnType<typeof healthFlags>) => f.map((x) => x.id);

describe("healthFlags", () => {
  it("aucune donnée : aucun flag", () => {
    expect(healthFlags({}, DAY)).toEqual([]);
  });

  it("FC repos : dérive > 5 bpm", () => {
    const rhr = [...pts("2026-09-05", Array(28).fill(50)), ...pts("2026-10-03", Array(7).fill(56))];
    const f = healthFlags({ rhr }, DAY);
    expect(ids(f)).toEqual(["rhr_drift"]);
    expect(f[0].detail).toContain("56.0");
  });
  it("FC repos : +5 exactement ne déclenche pas", () => {
    const rhr = [...pts("2026-09-05", Array(28).fill(50)), ...pts("2026-10-03", Array(7).fill(55))];
    expect(healthFlags({ rhr }, DAY)).toEqual([]);
  });
  it("FC repos : pas assez de valeurs récentes", () => {
    const rhr = [...pts("2026-09-05", Array(28).fill(50)), ...pts("2026-10-07", [60, 60, 60])];
    expect(healthFlags({ rhr }, DAY)).toEqual([]);
  });

  it("SpO2 : 3 nuits < 93 % sur 7", () => {
    const spo2_avg = pts("2026-10-03", [95, 92, 96, 91, 95, 90, 96]);
    expect(ids(healthFlags({ spo2_avg }, DAY))).toEqual(["spo2_low"]);
  });
  it("SpO2 : 2 nuits basses ne suffisent pas", () => {
    const spo2_avg = pts("2026-10-03", [95, 92, 96, 91, 95, 95, 96]);
    expect(healthFlags({ spo2_avg }, DAY)).toEqual([]);
  });

  it("HRV : 5 jours sur 7 sous baseline − 1σ", () => {
    const ref = pts("2026-09-05", Array.from({ length: 28 }, (_, i) => (i % 2 ? 62 : 58))); // moyenne 60, σ ≈ 2.04
    const recent = pts("2026-10-03", [50, 50, 50, 50, 50, 60, 61]);
    expect(ids(healthFlags({ hrv_night_avg: [...ref, ...recent] }, DAY))).toEqual(["hrv_low"]);
  });
  it("HRV : 4 jours bas ne suffisent pas", () => {
    const ref = pts("2026-09-05", Array.from({ length: 28 }, (_, i) => (i % 2 ? 62 : 58)));
    const recent = pts("2026-10-03", [50, 50, 50, 50, 60, 60, 61]);
    expect(healthFlags({ hrv_night_avg: [...ref, ...recent] }, DAY)).toEqual([]);
  });

  it("poids : variation EWMA > 1 kg/sem sur 14 j", () => {
    const weight_kg = pts("2026-09-26", Array.from({ length: 14 }, (_, i) => 80 - i * 0.5)); // -3.5 kg/sem brut
    expect(ids(healthFlags({ weight_kg }, DAY))).toEqual(["weight_swing"]);
  });
  it("poids : tendance réelle 1,5 kg/sem sur 40 j détectée (EWMA chauffé avant la fenêtre)", () => {
    const weight_kg = pts("2026-08-31", Array.from({ length: 40 }, (_, i) => 80 + (i * 1.5) / 7));
    expect(ids(healthFlags({ weight_kg }, DAY))).toEqual(["weight_swing"]);
  });
  it("poids : variation lente ignorée", () => {
    const weight_kg = pts("2026-09-26", Array.from({ length: 14 }, (_, i) => 80 - i * 0.02));
    expect(healthFlags({ weight_kg }, DAY)).toEqual([]);
  });

  it("coucher irrégulier : σ > 60 min sur 14 j", () => {
    const sleep_start_min = pts("2026-09-26", [600, 780, 600, 780, 600, 780, 600, 780, 600, 780]);
    expect(ids(healthFlags({ sleep_start_min }, DAY))).toEqual(["bedtime_irregular"]);
  });
  it("coucher régulier : pas de flag", () => {
    const sleep_start_min = pts("2026-09-26", [660, 670, 650, 665, 660, 655, 670, 660]);
    expect(healthFlags({ sleep_start_min }, DAY)).toEqual([]);
  });
});
