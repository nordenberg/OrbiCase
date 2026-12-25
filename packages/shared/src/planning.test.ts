import { describe, expect, it } from "vitest";
import { addDays, groupRanges, hoursField, isoWeek, isoWeekday, mondayOf, parseHours, scheduleAsLateAsPossible, planByPool, bookedOn, FREE_POOL, planningRange, deadlineMargins, missingByCase, lowestMargin } from "./planning";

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


describe("scheduleAsLateAsPossible", () => {
  // Mon 2026-03-30 … Fri 2026-04-03 with 6 h effective a day, weekend 0
  const week = ["2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03", "2026-04-04", "2026-04-05"]
    .map((day, i) => ({ day, minutes: i < 5 ? 360 : 0 }));
  const today = "2026-03-30";
  const day = (s: ReturnType<typeof scheduleAsLateAsPossible>, d: string, id: string) => s.byDay.get(d)?.get(id) ?? 0;

  it("puts the time on the last days before the deadline, the deadline day included", () => {
    const s = scheduleAsLateAsPossible(week, [{ id: "a", due: "2026-04-03", remaining: 480 }], today);
    expect(day(s, "2026-04-03", "a")).toBe(360);
    expect(day(s, "2026-04-02", "a")).toBe(120);
    expect(day(s, "2026-04-01", "a")).toBe(0);
    expect(s.overbooked.size).toBe(0);
  });

  it("skips days without time (a weekend before a Monday deadline)", () => {
    const s = scheduleAsLateAsPossible([...week, { day: "2026-04-06", minutes: 360 }],
      [{ id: "a", due: "2026-04-06", remaining: 480 }], today);
    expect(day(s, "2026-04-06", "a")).toBe(360);
    expect(day(s, "2026-04-03", "a")).toBe(120);
  });

  it("the later deadline takes the later hours; the earlier one fills backwards in what is left", () => {
    const s = scheduleAsLateAsPossible(week, [
      { id: "early", due: "2026-04-02", remaining: 360 },
      { id: "late", due: "2026-04-03", remaining: 600 },
    ], today);
    expect(day(s, "2026-04-03", "late")).toBe(360);
    expect(day(s, "2026-04-02", "late")).toBe(240);
    expect(day(s, "2026-04-02", "early")).toBe(120);
    expect(day(s, "2026-04-01", "early")).toBe(240);
  });

  it("the same deadline: the most important gets the earlier time", () => {
    const s = scheduleAsLateAsPossible(week, [
      { id: "p1", due: "2026-04-03", remaining: 360, priority: 1 },
      { id: "p3", due: "2026-04-03", remaining: 360, priority: 3 },
    ], today);
    expect(day(s, "2026-04-03", "p3")).toBe(360);
    expect(day(s, "2026-04-02", "p1")).toBe(360);
  });

  it("what does not fit before today is overbooked, and so is a passed deadline", () => {
    const s = scheduleAsLateAsPossible(week, [
      { id: "big", due: "2026-03-31", remaining: 900 },
      { id: "past", due: "2026-03-27", remaining: 60 },
    ], today);
    expect(day(s, "2026-03-31", "big") + day(s, "2026-03-30", "big")).toBe(720);
    expect(s.overbooked.get("big")).toBe(180);
    expect(s.overbooked.get("past")).toBe(60);
  });

  it("never before the start date", () => {
    const s = scheduleAsLateAsPossible(week, [{ id: "a", due: "2026-04-03", remaining: 900, start: "2026-04-02" }], today);
    expect(day(s, "2026-04-01", "a")).toBe(0);
    expect(s.overbooked.get("a")).toBe(180);
    expect(s.free.get("2026-04-01")).toBe(360);
  });
});

describe("planByPool", () => {
  const time = ["2026-03-30", "2026-03-31"].flatMap((day) => [
    { day, org_id: null, minutes: 240, effective: 120, wanted: null },
    { day, org_id: "A", minutes: 240, effective: 120, wanted: day === "2026-03-31" ? 360 : 240 },
  ]);
  const work = [
    { case_id: "a1", pool_org: "A", due_date: "2026-03-31", start_date: null, remaining_minutes: 300, priority: null },
    { case_id: "f1", pool_org: null, due_date: "2026-03-31", start_date: null, remaining_minutes: 60, priority: null },
    { case_id: "f2", pool_org: null, due_date: null, start_date: null, remaining_minutes: 60, priority: null },
  ];
  const plans = planByPool(time, work, "2026-03-30");

  it("plans each case only in its own pool's time", () => {
    const a = plans.get("A")!;
    expect(bookedOn(a, "2026-03-31")).toBe(120);
    expect(bookedOn(a, "2026-03-30")).toBe(120);
    expect(a.overbooked.get("a1")).toBe(60);
    const free = plans.get(FREE_POOL)!;
    expect(bookedOn(free, "2026-03-31")).toBe(60);
    expect(free.overbooked.size).toBe(0);
  });

  it("keeps cases without a deadline and overcommitted days apart", () => {
    expect(plans.get(FREE_POOL)!.undated).toEqual(["f2"]);
    expect(plans.get("A")!.short.get("2026-03-31")).toBe(120);
  });

  it("plans from today to the latest deadline, at least the shown weeks", () => {
    expect(planningRange("2026-03-31", [{ due_date: null }], 2)).toEqual({ from: "2026-03-31", to: "2026-04-12" });
    expect(planningRange("2026-03-31", [{ due_date: "2026-06-01" }], 2).to).toBe("2026-06-01");
  });
});

describe("deadlineMargins", () => {
  // Monday–Friday 6 h a day from Monday 2026-03-30, and the next Monday–Tuesday
  const days = ["2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03", "2026-04-04", "2026-04-05", "2026-04-06", "2026-04-07"]
    .map((day, i) => ({ day, minutes: i === 5 || i === 6 ? 0 : 360 }));
  const work = [
    { id: "A", due: "2026-04-01", remaining: 600 },
    { id: "B", due: "2026-04-03", remaining: 1500 },
    { id: "C", due: "2026-04-07", remaining: 240 },
  ];
  const rows = deadlineMargins(days, work, scheduleAsLateAsPossible(days, work, "2026-03-30"), "2026-03-30");

  it("subtracts everything due by each deadline from the time up to it", () => {
    expect(rows.map((r) => [r.day, r.available, r.due, r.margin])).toEqual([
      ["2026-04-01", 1080, 600, 480],
      ["2026-04-03", 1800, 2100, -300],
      ["2026-04-07", 2520, 2340, 180],
    ]);
  });

  it("counts the workdays left, not weekends", () => {
    expect(rows.map((r) => r.workdays)).toEqual([3, 5, 7]);
  });

  it("free time by a day never counts time later deadlines need", () => {
    expect(rows[0]!.free).toBe(0);      // Wednesday's 8 h are needed for Friday
    expect(rows[2]!.free).toBe(480);    // C needs 4 of Monday–Tuesday's 12 h
  });

  it("a passed deadline counts from today", () => {
    const r = deadlineMargins(days, [{ id: "X", due: "2026-03-20", remaining: 60 }],
      scheduleAsLateAsPossible(days, [{ id: "X", due: "2026-03-20", remaining: 60 }], "2026-03-30"), "2026-03-30");
    expect(r).toEqual([{ day: "2026-03-30", cases: ["X"], available: 360, workdays: 1, due: 60, margin: 300, free: 360 }]);
  });
});

describe("missingByCase and lowestMargin", () => {
  const days = ["2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03"].map((day) => ({ day, minutes: 360 }));

  it("gives what a deadline lacks to the cases due then, least important first", () => {
    const work = [
      { id: "A", due: "2026-04-01", remaining: 600 },
      { id: "B", due: "2026-04-03", remaining: 1200, priority: 1 },
      { id: "C", due: "2026-04-03", remaining: 300, priority: 3 },
    ];
    const plan = planByPool(days.map((d) => ({ day: d.day, org_id: null, minutes: d.minutes, effective: d.minutes, wanted: null })),
      work.map((w) => ({ case_id: w.id, pool_org: null, due_date: w.due, start_date: null, remaining_minutes: w.remaining, priority: w.priority ?? null })),
      "2026-03-30").get(FREE_POOL)!;
    // Friday: 30 h available, 35 h due → 5 h short: C (prio 3) first, then B
    expect([...plan.missing]).toEqual([["C", 300]]);
    expect(lowestMargin(plan)).toMatchObject({ day: "2026-04-03", margin: -300 });
  });

  it("does not blame later cases for what an earlier deadline already lacks", () => {
    const margins = [
      { day: "d1", cases: ["A"], available: 0, workdays: 0, due: 0, margin: -120, free: 0 },
      { day: "d2", cases: ["B"], available: 0, workdays: 0, due: 0, margin: -60, free: 0 },
      { day: "d3", cases: ["C"], available: 0, workdays: 0, due: 0, margin: -180, free: 0 },
    ];
    const work = [{ id: "A", due: "d1", remaining: 500 }, { id: "B", due: "d2", remaining: 500 }, { id: "C", due: "d3", remaining: 500 }];
    expect([...missingByCase(margins, work)]).toEqual([["A", 120], ["C", 60]]);
    expect(lowestMargin({ margins })?.day).toBe("d3");
  });
});
