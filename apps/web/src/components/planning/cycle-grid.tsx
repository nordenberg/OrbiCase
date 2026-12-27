"use client";

import { useTranslation } from "react-i18next";
import { addDays, hoursField, MAX_CYCLE_WEEKS, mondayOf, parseHours } from "@orbicase/shared";
import { useFormat } from "@/lib/i18n";

export const INPUT = "rounded-md border border-zinc-300 px-2 py-1 text-sm";

/** A repeating cycle being edited: hours as typed, for all 12 possible weeks (only `weeks` are used). */
export type CycleValue = { weeks: number; week1: string; cells: string[][] };

export function cycleValue(weeks: number, week1: string, minutes: (week: number, day: number) => number,
                           decimal: "," | "."): CycleValue {
  return {
    weeks,
    week1,
    cells: Array.from({ length: MAX_CYCLE_WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => hoursField(minutes(w, d), decimal))),
  };
}

/** Minutes for the used weeks, week 1 Monday first – or null while some field is not valid. */
export function cycleMinutes(v: CycleValue): number[] | null {
  const flat = v.cells.slice(0, v.weeks).flat().map(parseHours);
  return flat.some((m) => m === null) ? null : (flat as number[]);
}

/** The cycle editor: number of weeks, the Monday week 1 starts, hours per weekday and week. */
export function CycleGrid({ value, onChange }: { value: CycleValue; onChange: (v: CycleValue) => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm"><CycleControls value={value} onChange={onChange} /></div>
      <div className="mt-3"><CycleTable value={value} onChange={onChange} /></div>
    </>
  );
}

/** The cycle's length and, for more than one week, the Monday week 1 starts – to sit on a row. */
export function CycleControls({ value, onChange }: { value: CycleValue; onChange: (v: CycleValue) => void }) {
  const { t } = useTranslation();
  const { weeks, week1 } = value;
  return (
    <>
      <label className="flex items-center gap-2">
        {t("planning.cycleWeeks")}
        <select value={weeks} onChange={(e) => onChange({ ...value, weeks: Number(e.target.value) })} className={INPUT}>
          {Array.from({ length: MAX_CYCLE_WEEKS }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{t("planning.weeksOption", { count: n })}</option>
          ))}
        </select>
      </label>
      {weeks > 1 && (
        <label className="flex items-center gap-2">
          {t("planning.week1Starts")}
          <input type="date" value={week1} onChange={(e) => e.target.value && onChange({ ...value, week1: mondayOf(e.target.value) })} className={INPUT} />
        </label>
      )}
    </>
  );
}

/** Hours per weekday, one line per week of the cycle, with the week's total. */
export function CycleTable({ value, onChange }: { value: CycleValue; onChange: (v: CycleValue) => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const weekdays = Array.from({ length: 7 }, (_, d) => format.weekday(addDays("2026-01-05", d))); // a Monday
  const { weeks, cells } = value;
  return (
    <div className="overflow-x-auto">
      <table className="text-sm">
        <thead>
          <tr className="text-xs text-zinc-500">
            <th className="pr-3 text-left font-normal" />
            {weekdays.map((d) => <th key={d} className="px-1 text-center font-normal">{d}</th>)}
            <th className="pl-3 text-right font-normal">{t("planning.available")}</th>
          </tr>
        </thead>
        <tbody>
          {cells.slice(0, weeks).map((row, w) => (
            <tr key={w}>
              <td className="whitespace-nowrap pr-3 text-xs text-zinc-500">{weeks > 1 ? t("planning.weekN", { n: w + 1 }) : ""}</td>
              {row.map((v, d) => (
                <td key={d} className="px-1 py-0.5">
                  <input
                    value={v}
                    inputMode="decimal"
                    aria-label={`${t("planning.weekN", { n: w + 1 })} ${weekdays[d]}`}
                    onChange={(e) => onChange({
                      ...value,
                      cells: cells.map((r, i) => (i === w ? r.map((x, j) => (j === d ? e.target.value : x)) : r)),
                    })}
                    className={`w-12 rounded border px-1 py-0.5 text-right ${parseHours(v) === null ? "border-red-400 bg-red-50" : "border-zinc-300"}`}
                  />
                </td>
              ))}
              <td className="pl-3 text-right tabular-nums text-zinc-600">
                {format.hours(row.reduce((s, x) => s + (parseHours(x) ?? 0), 0))} h
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
