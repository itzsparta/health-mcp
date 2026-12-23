import { describe, expect, it } from "vitest";
import { recompoVerdict } from "../../src/metrics/recompo";

describe("recompoVerdict", () => {
  it("recompo : gras en baisse, muscle stable ou en hausse", () => {
    expect(recompoVerdict(-0.3, 0)).toBe("recompo");
    expect(recompoVerdict(-0.3, 0.2)).toBe("recompo");
    expect(recompoVerdict(-0.3, -0.1)).toBe("recompo"); // -0.1 = limite de stabilité
  });
  it("perte mixte : gras et muscle en baisse", () => {
    expect(recompoVerdict(-0.3, -0.2)).toBe("perte mixte");
  });
  it("prise de gras : gras en hausse, muscle stable ou en baisse", () => {
    expect(recompoVerdict(0.2, 0)).toBe("prise de gras");
    expect(recompoVerdict(0.2, 0.1)).toBe("prise de gras"); // 0,1 = limite de stabilité
    expect(recompoVerdict(0.2, -0.3)).toBe("prise de gras");
  });
  it("prise de masse : gras et muscle en hausse, autant ou plus de muscle", () => {
    expect(recompoVerdict(0.2, 0.3)).toBe("prise de masse");
    expect(recompoVerdict(0.2, 0.2)).toBe("prise de masse");
  });
  it("prise de masse, surtout du gras : le gras monte plus vite que le muscle", () => {
    expect(recompoVerdict(0.18, 0.12)).toBe("prise de masse, surtout du gras");
  });
  it("stable dans la zone ±0,1", () => {
    expect(recompoVerdict(0.05, -0.5)).toBe("stable");
  });
  it("insuffisant sans pente", () => {
    expect(recompoVerdict(null, 0)).toBe("insuffisant");
    expect(recompoVerdict(-0.3, null)).toBe("insuffisant");
  });
});
