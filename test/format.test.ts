import { describe, expect, it } from "vitest";
import { arrow, bedtime, fmt, signed, table } from "../src/format";

describe("format", () => {
  it("fmt : n/d pour null, undefined, NaN", () => {
    expect(fmt(null)).toBe("n/d");
    expect(fmt(undefined)).toBe("n/d");
    expect(fmt(NaN)).toBe("n/d");
    expect(fmt(72.345, 1, "kg")).toBe("72.3 kg");
    expect(fmt(9000)).toBe("9000");
  });
  it("signed", () => {
    expect(signed(3.21, 1, "%")).toBe("+3.2 %");
    expect(signed(-0.5, 2, "kg/sem")).toBe("-0.50 kg/sem");
    expect(signed(null)).toBe("n/d");
  });
  it("arrondi à zéro : ni -0 ni +0", () => {
    expect(fmt(-0.04, 1)).toBe("0.0");
    expect(signed(-0.3, 0, "%")).toBe("0 %");
    expect(signed(-0.04, 1)).toBe("0.0");
    expect(signed(0.3, 0, "%")).toBe("0 %");
    expect(signed(-0, 1)).toBe("0.0");
  });
  it("table markdown", () => {
    expect(table(["A", "B"], [["1", "2"]])).toBe("| A | B |\n|---|---|\n| 1 | 2 |");
  });
  it("arrow : = sous 1σ, sens favorable marqué", () => {
    expect(arrow(0.5, "up")).toBe("=");
    expect(arrow(null, "up")).toBe("=");
    expect(arrow(1.5, "up")).toBe("↑ ✓");
    expect(arrow(1.5, "down")).toBe("↑ ⚠");
    expect(arrow(-2, "down")).toBe("↓ ✓");
    expect(arrow(-2, "neutral")).toBe("↓");
  });
  it("bedtime : minutes après midi → hh:mm", () => {
    expect(bedtime(690)).toBe("23:30");
    expect(bedtime(780)).toBe("01:00");
  });
});
