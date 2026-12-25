import { describe, expect, it } from "vitest";
import { addDays, groupRanges, hoursField, isoWeek, isoWeekday, mondayOf, parseHours } from "./planning";

describe("dates", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("weekdays and Mondays", () => {
    expect(isoWeekday("2026-12-25")).toBe(5); // Friday
    expect(isoWeekday("2026-12-27")).toBe(7);
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
  });
  it("ISO week numbers, also around New Year", () => {
    expect(isoWeek("2026-12-25")).toBe(52);
    expect(isoWeek("2026-12-31")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
  });
});

describe("hours", () => {
  it("reads hours as people type them", () => {
    expect(parseHours("8")).toBe(480);
    expect(parseHours("7,5")).toBe(450);
    expect(parseHours("7.5")).toBe(450);
    expect(parseHours("7:30")).toBe(450);
    expect(parseHours("")).toBe(0);
    expect(parseHours("25")).toBeNull();
    expect(parseHours("åtta")).toBeNull();
  });
  it("shows minutes as hours", () => {
    expect(hoursField(450)).toBe("7,5");
    expect(hoursField(450, ".")).toBe("7.5");
    expect(hoursField(480)).toBe("8");
  });
});

describe("groupRanges", () => {
  it("joins consecutive days with the same value", () => {
    const rows = [
      { day: "2026-07-01", kind: "vacation" }, { day: "2026-07-03", kind: "vacation" },
      { day: "2026-07-02", kind: "vacation" }, { day: "2026-07-04", kind: "sick" },
    ];
    expect(groupRanges(rows, (a, b) => a.kind === b.kind).map((r) => `${r.from}..${r.to} ${r.first.kind}`))
      .toEqual(["2026-07-01..2026-07-03 vacation", "2026-07-04..2026-07-04 sick"]);
  });
});
