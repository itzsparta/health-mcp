import { describe, expect, it } from "vitest";
import { baseline, deviation, ewma, inWindow, mean, slopePerWeek, std, weeklyMeans } from "../../src/metrics/stats";
import { pts } from "../helpers";

describe("mean / std", () => {
  it("gère le vide", () => {
    expect(mean([])).toBeNull();
    expect(std([1])).toBeNull();
  });
  it("calcule l'écart-type échantillon", () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(std([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(Math.sqrt(32 / 7), 10);
  });
});

describe("inWindow", () => {
  it("borne incluse des deux côtés", () => {
    const s = pts("2026-10-01", [1, 2, 3, 4]);
    expect(inWindow(s, "2026-10-02", "2026-10-03").map((p) => p.value)).toEqual([2, 3]);
  });
});

describe("baseline", () => {
  it("est insuffisante sous 7 valeurs", () => {
    const s = pts("2026-09-01", [50, 50, 50, 50, 50, 50]);
    expect(baseline(s, "2026-09-10", 28)).toEqual({ ok: false, n: 6 });
  });
  it("exclut le jour évalué et les jours hors fenêtre", () => {
    // 28 jours à 50 avant le 2026-10-29, puis une valeur aberrante le jour même
    const s = [...pts("2026-10-01", Array(28).fill(50)), { day: "2026-10-29", value: 500 }, { day: "2026-09-01", value: 999 }];
    const b = baseline(s, "2026-10-29", 28);
    expect(b).toEqual({ ok: true, mean: 50, std: 0, n: 28 });
  });
  it("tolère les trous", () => {
    const s = pts("2026-10-01", [60, null, 62, null, 58, 60, null, 61, 59, 60]);
    const b = baseline(s, "2026-10-11", 28);
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.n).toBe(7);
  });
});

describe("deviation", () => {
  it("renvoie % et z", () => {
    expect(deviation(110, { ok: true, mean: 100, std: 5, n: 10 })).toEqual({ pct: 10, z: 2 });
  });
  it("z nul si std = 0, null si baseline insuffisante", () => {
    expect(deviation(110, { ok: true, mean: 100, std: 0, n: 10 })).toEqual({ pct: 10, z: null });
    expect(deviation(110, { ok: false, n: 3 })).toBeNull();
  });
});

describe("ewma", () => {
  it("lisse dans l'ordre chronologique", () => {
    const s = [{ day: "2026-10-02", value: 20 }, { day: "2026-10-01", value: 10 }];
    expect(ewma(s, 0.5)).toEqual([{ day: "2026-10-01", value: 10 }, { day: "2026-10-02", value: 15 }]);
  });
});

describe("slopePerWeek", () => {
  it("donne la pente hebdomadaire malgré les trous", () => {
    const s = pts("2026-10-01", [70, null, 70.2, 70.3, null, 70.5, 70.6]);
    expect(slopePerWeek(s)).toBeCloseTo(0.7, 6);
  });
  it("est nulle avec moins de 2 points", () => {
    expect(slopePerWeek(pts("2026-10-01", [70]))).toBeNull();
  });
});

describe("weeklyMeans", () => {
  it("moyenne par semaine ISO (lundi)", () => {
    const s = pts("2026-10-04", [1, 2, 4]); // dim 4, lun 5, mar 6
    expect(weeklyMeans(s)).toEqual([{ day: "2026-09-28", value: 1 }, { day: "2026-10-05", value: 3 }]);
  });
});
