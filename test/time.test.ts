import { describe, expect, it } from "vitest";
import { addDays, dayDiff, dayRange, mondayOf, parisDay, parisHour } from "../src/time";

describe("time", () => {
  it("parisDay suit l'heure d'hiver (UTC+1)", () => {
    expect(parisDay(Date.parse("2026-01-14T23:30:00Z"))).toBe("2026-01-15");
  });
  it("parisDay suit l'heure d'été (UTC+2)", () => {
    expect(parisDay(Date.parse("2026-07-14T22:30:00Z"))).toBe("2026-07-15");
    expect(parisDay(Date.parse("2026-07-14T21:30:00Z"))).toBe("2026-07-14");
  });
  it("parisHour vaut 5 pour le bon cron selon la saison", () => {
    expect(parisHour(Date.parse("2026-01-15T04:00:00Z"))).toBe(5);
    expect(parisHour(Date.parse("2026-01-15T03:00:00Z"))).toBe(4);
    expect(parisHour(Date.parse("2026-07-15T03:00:00Z"))).toBe(5);
    expect(parisHour(Date.parse("2026-07-15T04:00:00Z"))).toBe(6);
  });
  it("addDays traverse mois, années et changement d'heure", () => {
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
  it("dayDiff et dayRange", () => {
    expect(dayDiff("2026-02-27", "2026-03-01")).toBe(2);
    expect(dayRange("2026-02-27", "2026-03-01")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
    expect(dayRange("2026-03-02", "2026-03-01")).toEqual([]);
  });
  it("mondayOf renvoie le lundi de la semaine", () => {
    expect(mondayOf("2026-10-09")).toBe("2026-10-05"); // vendredi
    expect(mondayOf("2026-10-05")).toBe("2026-10-05"); // lundi
    expect(mondayOf("2026-10-11")).toBe("2026-10-05"); // dimanche
  });
});
