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
