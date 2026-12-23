import { describe, expect, it } from "vitest";
import { acwr, type LoadPoint } from "../../src/metrics/acwr";
import { addDays } from "../../src/time";

const daily = (end: string, values: number[]): LoadPoint[] =>
  values.map((load, i) => ({ day: addDays(end, i - values.length + 1), load }));

describe("acwr", () => {
  it("charge constante : ratio 1, zone ok", () => {
    const r = acwr(daily("2026-10-09", Array(28).fill(100)), "2026-10-09");
    expect(r.ratio).toBeCloseTo(1, 10);
    expect(r.zone).toBe("ok");
  });
  it("pic récent : surcharge", () => {
    const r = acwr(daily("2026-10-09", [...Array(21).fill(100), ...Array(7).fill(300)]), "2026-10-09");
    expect(r.acute).toBe(300);
    expect(r.chronic).toBe(150);
    expect(r.zone).toBe("surcharge");
  });
  it("arrêt récent : sous-charge", () => {
    const r = acwr(daily("2026-10-09", [...Array(21).fill(100), ...Array(7).fill(0)]), "2026-10-09");
    expect(r.zone).toBe("sous-charge");
  });
  it("plusieurs séances le même jour s'additionnent ; charge hors fenêtre ignorée", () => {
    const loads = [{ day: "2026-10-09", load: 70 }, { day: "2026-10-09", load: 70 }, { day: "2026-09-01", load: 999 }];
    const r = acwr(loads, "2026-10-09");
    expect(r.acute).toBeCloseTo(20, 10);
    expect(r.chronic).toBeCloseTo(5, 10);
  });
  it("aucune charge : ratio null", () => {
    expect(acwr([], "2026-10-09")).toEqual({ acute: 0, chronic: 0, ratio: null, zone: null });
  });
});
