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
