// Resource planning (3.H): small date and hour helpers shared by web and app. Dates are
// ISO strings (YYYY-MM-DD) for whole days, so no time zone can move them.

export const MAX_CYCLE_WEEKS = 12;
export const DEFAULT_DAY_MINUTES = [480, 480, 480, 480, 480, 0, 0] as const; // Monday first

export const OFF_KINDS = ["vacation", "sick", "parental", "leave", "other"] as const;
export type OffKind = (typeof OFF_KINDS)[number];

const toDate = (iso: string) => new Date(`${iso}T12:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const isoWeekday = (iso: string) => ((toDate(iso).getUTCDay() + 6) % 7) + 1;

/** The Monday of the week the day is in. */
export const mondayOf = (iso: string) => addDays(iso, 1 - isoWeekday(iso));

/** ISO week number (for week headings). */
export function isoWeek(iso: string): number {
  const thursday = toDate(addDays(iso, 4 - isoWeekday(iso)));
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.getTime() - jan1) / 86_400_000 / 7) + 1;
}

/** "7,5" / "7.5" / "7:30" / "" → minutes (450 / 450 / 450 / 0); null when not a time of day. */
export function parseHours(input: string): number | null {
  const s = input.trim().replace(",", ".");
  if (!s) return 0;
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(s);
  const minutes = hm ? Number(hm[1]) * 60 + Number(hm[2]) : /^\d{1,2}(\.\d+)?$/.test(s) ? Math.round(Number(s) * 60) : NaN;
  return Number.isFinite(minutes) && minutes >= 0 && minutes <= 1440 ? minutes : null;
}

/** Minutes as an hours field shows them: 450 → "7,5" (sv) / "7.5" (en); 0 → "0". */
export function hoursField(minutes: number, decimal: "," | "." = ","): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return String(h).replace(".", decimal);
}

/** Consecutive days with the same value become one range (for lists of days off). */
export function groupRanges<T extends { day: string }>(rows: readonly T[], same: (a: T, b: T) => boolean) {
  const out: { from: string; to: string; first: T }[] = [];
  for (const r of [...rows].sort((a, b) => (a.day < b.day ? -1 : 1))) {
    const last = out[out.length - 1];
    if (last && addDays(last.to, 1) === r.day && same(last.first, r)) last.to = r.day;
    else out.push({ from: r.day, to: r.day, first: r });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Load: as late as possible (3.H.3, decision 2026-12-25)
// ---------------------------------------------------------------------------

/** A person's effective minutes per day (availability().effective), today and onwards. */
export type CapacityDay = { day: string; minutes: number };

/** Open work the person is assignee for. Without a deadline it is not planned (shown apart). */
export type PlannedWork = {
  id: string;
  due: string;
  remaining: number;           // effective minutes
  start?: string | null;       // earliest day
  priority?: number | null;    // 1 = most important
};

export type Schedule = {
  /** Minutes per day per case. */
  byDay: Map<string, Map<string, number>>;
  /** Minutes that did not fit between today (or the start date) and the deadline, per case: overbooked. */
  overbooked: Map<string, number>;
  /** Free minutes left per day. */
  free: Map<string, number>;
};

/**
 * Places each case's remaining time on the last days before its deadline (the deadline day
 * included), in the person's effective time. Cases share the days: the latest deadline takes the
 * latest hours, the next fills backwards in what is left; with the same deadline the most
 * important gets the earlier time. Nothing goes before today or the start date; what does not fit
 * – and everything of a case whose deadline has passed – is overbooked.
 */
export function scheduleAsLateAsPossible(capacity: readonly CapacityDay[], work: readonly PlannedWork[], today: string): Schedule {
  const free = new Map<string, number>();
  for (const c of capacity) if (c.day >= today) free.set(c.day, Math.max(0, c.minutes));
  const days = [...free.keys()].sort();
  const byDay = new Map<string, Map<string, number>>();
  const overbooked = new Map<string, number>();

  // Latest deadline first; same deadline: least important first (so the most important ends up earlier).
  const rank = (p: number | null | undefined) => p ?? 4;
  const order = [...work]
    .filter((w) => w.remaining > 0)
    .sort((a, b) => (a.due !== b.due ? (a.due < b.due ? 1 : -1) : rank(b.priority) - rank(a.priority) || (a.id < b.id ? -1 : 1)));

  for (const w of order) {
    let left = w.remaining;
    const earliest = w.start && w.start > today ? w.start : today;
    for (let i = days.length - 1; i >= 0 && left > 0; i--) {
      const day = days[i]!;
      if (day > w.due) continue;
      if (day < earliest) break;
      const take = Math.min(free.get(day) ?? 0, left);
      if (take <= 0) continue;
      free.set(day, (free.get(day) ?? 0) - take);
      left -= take;
      const cell = byDay.get(day) ?? new Map<string, number>();
      cell.set(w.id, (cell.get(w.id) ?? 0) + take);
      byDay.set(day, cell);
    }
    if (left > 0) overbooked.set(w.id, left);
  }
  return { byDay, overbooked, free };
}

// ---------------------------------------------------------------------------
// Pools: free time and engagements (3.H.1, 0031)
// ---------------------------------------------------------------------------

/** The free time (the own organization, private cases, customers without an engagement). */
export const FREE_POOL = "";

/** planning_time(): a pool's time on a day. org_id null = free time. */
export type PoolDay = { day: string; org_id: string | null; effective: number; minutes: number; wanted: number | null };
/** planning_load(): open work and the pool it is planned in (pool_org null = free time). */
export type PoolWork = {
  case_id: string; pool_org: string | null; due_date: string | null; start_date: string | null;
  remaining_minutes: number; priority: number | null;
};

export type PoolPlan = Schedule & {
  /** Effective minutes per day. */
  capacity: Map<string, number>;
  /** Minutes per day an engagement asks for but does not get (the day is overcommitted). */
  short: Map<string, number>;
  /** Cases without a deadline: not planned. */
  undated: string[];
  /** One row per deadline: is there time for everything due by then? */
  margins: MarginRow[];
  /** Minutes short in all by each case's deadline (cases due when the margin is below zero). */
  missing: Map<string, number>;
};

/** Plans each pool on its own: its cases, as late as possible, in its effective time. */
export function planByPool(time: readonly PoolDay[], work: readonly PoolWork[], today: string): Map<string, PoolPlan> {
  const pools = new Map<string, { days: CapacityDay[]; short: Map<string, number>; work: PlannedWork[]; undated: string[] }>();
  const pool = (key: string) => {
    let p = pools.get(key);
    if (!p) pools.set(key, (p = { days: [], short: new Map(), work: [], undated: [] }));
    return p;
  };
  for (const d of time) {
    const p = pool(d.org_id ?? FREE_POOL);
    p.days.push({ day: d.day, minutes: d.effective });
    if (d.wanted !== null && d.wanted > d.minutes) p.short.set(d.day, d.wanted - d.minutes);
  }
  for (const w of work) {
    const p = pool(w.pool_org ?? FREE_POOL);
    if (w.due_date) p.work.push({ id: w.case_id, due: w.due_date, remaining: w.remaining_minutes, start: w.start_date, priority: w.priority });
    else p.undated.push(w.case_id);
  }
  const out = new Map<string, PoolPlan>();
  for (const [key, p] of pools) {
    const schedule = scheduleAsLateAsPossible(p.days, p.work, today);
    out.set(key, {
      ...schedule,
      capacity: new Map(p.days.map((d) => [d.day, Math.max(0, d.minutes)])),
      short: p.short,
      undated: p.undated,
      margins: deadlineMargins(p.days, p.work, schedule, today),
      missing: new Map(),
    });
    out.get(key)!.missing = shortByDeadline(out.get(key)!.margins);
  }
  return out;
}

/** Booked minutes on one day of a plan. */
export function bookedOn(plan: Schedule, day: string): number {
  let sum = 0;
  for (const m of plan.byDay.get(day)?.values() ?? []) sum += m;
  return sum;
}

/** The planning range: from today until the latest deadline (at least `weeks` weeks, at most 400 days). */
export function planningRange(today: string, work: readonly { due_date: string | null }[], weeks: number): { from: string; to: string } {
  const min = addDays(mondayOf(today), weeks * 7 - 1);
  const latest = work.reduce((m, w) => (w.due_date && w.due_date > m ? w.due_date : m), min);
  const max = addDays(today, 400);
  return { from: today, to: latest > max ? max : latest };
}

// ---------------------------------------------------------------------------
// Margin per deadline (3.H.3, decision 2026-12-25)
// ---------------------------------------------------------------------------

export type MarginRow = {
  /** A day something is due (a passed deadline counts as today). */
  day: string;
  /** Cases due that day. */
  cases: string[];
  /** Effective minutes from today up to and including the day. */
  available: number;
  /** Days with time from today up to and including the day (workdays left). */
  workdays: number;
  /** Remaining minutes in all cases due by the day. */
  due: number;
  /** available − due: below 0 = that much does not fit by the day. */
  margin: number;
  /** Minutes still free by the day once everything is in place: room for new work due then. */
  free: number;
};

/**
 * For every deadline: the time available from today up to that day minus the remaining time in
 * every case due by then. Free = what is left before the day after all work is placed as late as
 * possible – the smallest margin from that day on, so new work due then never pushes later work
 * out (start dates included).
 */
export function deadlineMargins(capacity: readonly CapacityDay[], work: readonly PlannedWork[], schedule: Schedule, today: string): MarginRow[] {
  const byDay = new Map<string, string[]>();
  const remaining = new Map<string, number>();
  for (const w of work) {
    if (w.remaining <= 0) continue;
    const day = w.due < today ? today : w.due;
    byDay.set(day, [...(byDay.get(day) ?? []), w.id]);
    remaining.set(day, (remaining.get(day) ?? 0) + w.remaining);
  }
  const caps = [...capacity].filter((c) => c.day >= today).sort((a, b) => (a.day < b.day ? -1 : 1));
  const rows: MarginRow[] = [];
  let available = 0, due = 0, free = 0, workdays = 0, i = 0;
  for (const day of [...byDay.keys()].sort()) {
    for (; i < caps.length && caps[i]!.day <= day; i++) {
      available += Math.max(0, caps[i]!.minutes);
      if (caps[i]!.minutes > 0) workdays++;
      free += schedule.free.get(caps[i]!.day) ?? 0;
    }
    due += remaining.get(day)!;
    rows.push({ day, cases: byDay.get(day)!, available, workdays, due, margin: available - due, free });
  }
  return rows;
}

/** Free minutes by a day (inclusive): room for new work due then. */
export function freeBy(plan: Schedule, day: string): number {
  let sum = 0;
  for (const [d, m] of plan.free) if (d <= day) sum += m;
  return sum;
}

/**
 * What is short in all by each case's deadline (decision 2026-12-26): the margin of its deadline
 * when below zero – everything due by then counts, so it matches the summary ("−4" on the case
 * due 8 Jan when 4 h are short in all by 8 Jan).
 */
export function shortByDeadline(margins: readonly MarginRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of margins) if (r.margin < 0) for (const id of r.cases) out.set(id, -r.margin);
  return out;
}

/** The lowest margin of a plan and the day it falls on (the last such day): the room until then. */
export function lowestMargin(plan: { margins: readonly MarginRow[] }): MarginRow | null {
  let low: MarginRow | null = null;
  for (const r of plan.margins) if (!low || r.margin <= low.margin) low = r;
  return low;
}

// ---------------------------------------------------------------------------
// Weeks, for the team planning (3.H.5, decision 2026-12-26)
// ---------------------------------------------------------------------------

/** The Mondays of `n` weeks from this week – from next week on a Saturday or Sunday. */
export function weekStarts(today: string, n: number): string[] {
  const first = isoWeekday(today) >= 6 ? addDays(mondayOf(today), 7) : mondayOf(today);
  return Array.from({ length: n }, (_, i) => addDays(first, i * 7));
}

/**
 * The lowest margin each week: the lowest of the week's deadlines and of the week's end (time up
 * to Sunday − everything due by then), so a week without deadlines shows its room too.
 */
export function weeklyMargins(plan: { capacity: Map<string, number>; margins: readonly MarginRow[] }, weeks: readonly string[]): number[] {
  const days = [...plan.capacity.keys()].sort();
  return weeks.map((start, i) => {
    const end = addDays(start, 6);
    let available = 0;
    for (const d of days) if (d <= end) available += plan.capacity.get(d)!;
    let due = 0, low = Number.POSITIVE_INFINITY;
    for (const r of plan.margins) {
      if (r.day > end) break;
      due = r.due;
      if (r.day >= start || i === 0) low = Math.min(low, r.margin);
    }
    return Math.min(low, available - due);
  });
}

/** Hours per week by deadline (a passed deadline counts this week), and what is due later. */
export function hoursByWeek(work: readonly { due_date: string | null; remaining_minutes: number }[], weeks: readonly string[]): { weeks: number[]; later: number; total: number } {
  const out = weeks.map(() => 0);
  let later = 0, total = 0;
  const last = weeks.length ? addDays(weeks[weeks.length - 1]!, 6) : "";
  for (const w of work) {
    if (!w.due_date) continue;
    total += w.remaining_minutes;
    if (w.due_date > last) { later += w.remaining_minutes; continue; }
    let i = weeks.findIndex((s) => w.due_date! <= addDays(s, 6));
    if (i < 0) i = 0;
    out[i]! += w.remaining_minutes;
  }
  return { weeks: out, later, total };
}
