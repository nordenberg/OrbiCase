"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { addDays, isoWeek, mondayOf, todayIso } from "@orbicase/shared";
import { useFormat } from "@/lib/i18n";

/**
 * A date field with one tab stop (decision 2026-12-28): the browser's own date input stops at day,
 * month and year, and its calendar shows no weeks. Type a date (2027-01-12, 12/1, 12/1 2027, 12.1)
 * or open the calendar – with week numbers – by clicking or with Arrow down. Value: YYYY-MM-DD or "".
 * Enter is passed on to onKeyDown (in the inbox it creates the case).
 */
export function DateField({ value, onChange, onKeyDown, label, className = "" }: {
  value: string; onChange: (iso: string) => void; onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  label: string; className?: string;
}) {
  const [text, setText] = useState<string | null>(null);  // what is typed, until it leaves the field
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  function type(s: string) {
    setText(s);
    const iso = parseDate(s);
    if (iso !== null) onChange(iso);
  }

  return (
    <span ref={box} className="relative inline-flex">
      <input
        value={text ?? value}
        onChange={(e) => type(e.target.value)}
        onBlur={() => setText(null)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); return; }
          if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
          if (e.key === "Tab") setOpen(false);
          if (e.key === "Enter") { setOpen(false); setText(null); }
          onKeyDown?.(e);
        }}
        aria-label={label} title={label} inputMode="numeric" autoComplete="off"
        className={className}
      />
      {open && <Calendar value={value} onPick={(iso) => { onChange(iso); setText(null); setOpen(false); }} />}
    </span>
  );
}

/** A month, Monday first, with the ISO week number in front of each row. */
function Calendar({ value, onPick }: { value: string; onPick: (iso: string) => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const today = todayIso();
  const [month, setMonth] = useState(() => `${(value || today).slice(0, 7)}-01`);
  const start = mondayOf(month);
  const rows = Array.from({ length: 6 }, (_, w) => addDays(start, w * 7))
    .filter((mon, i) => i === 0 || mon.slice(0, 7) <= month.slice(0, 7));
  const shift = (n: number) => {
    const d = new Date(`${month}T00:00`);
    d.setMonth(d.getMonth() + n);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`);
  };
  const nav = "rounded px-2 text-zinc-600 hover:bg-zinc-100";
  return (
    // Not reachable with Tab: the field itself is the one tab stop; the calendar is for the mouse.
    <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-lg border border-zinc-300 bg-white p-2 text-sm shadow-lg"
      onMouseDown={(e) => e.preventDefault()}>
      <div className="mb-1 flex items-center justify-between">
        <button type="button" tabIndex={-1} onClick={() => shift(-1)} className={nav} aria-label={t("dateField.previous")}>‹</button>
        <span className="font-medium capitalize">{format.monthYear(month)}</span>
        <button type="button" tabIndex={-1} onClick={() => shift(1)} className={nav} aria-label={t("dateField.next")}>›</button>
      </div>
      <table className="w-full text-center tabular-nums">
        <thead>
          <tr className="text-xs text-zinc-500">
            <th className="w-8 font-normal">{t("dateField.week")}</th>
            {Array.from({ length: 7 }, (_, i) => <th key={i} className="font-normal">{format.weekday(addDays(start, i))}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((mon) => (
            <tr key={mon}>
              <td className="text-xs text-zinc-400">{isoWeek(mon)}</td>
              {Array.from({ length: 7 }, (_, i) => {
                const d = addDays(mon, i);
                const other = d.slice(0, 7) !== month.slice(0, 7);
                return (
                  <td key={d} className="p-0.5">
                    <button type="button" tabIndex={-1} onClick={() => onPick(d)}
                      className={`h-7 w-7 rounded ${d === value ? "bg-zinc-900 text-white" : d === today ? "ring-1 ring-blue-500" : "hover:bg-zinc-100"} ${other && d !== value ? "text-zinc-300" : ""} ${i >= 5 && !other && d !== value ? "text-zinc-500" : ""}`}>
                      {Number(d.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 flex justify-between text-xs">
        <button type="button" tabIndex={-1} onClick={() => onPick(today)} className="text-blue-700 hover:underline">{t("dateField.today")}</button>
        <button type="button" tabIndex={-1} onClick={() => onPick("")} className="text-zinc-500 hover:underline">{t("dateField.clear")}</button>
      </div>
    </div>
  );
}

/**
 * A typed date as YYYY-MM-DD, or null while it is not one yet. "" = no date. Accepts 2027-01-12,
 * 12/1, 12/1 2027, 12.1.27; without a year: the coming such day.
 */
export function parseDate(input: string): string | null {
  const s = input.trim();
  if (!s) return "";
  const valid = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
      ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/. ]+(\d{2}|\d{4}))?$/.exec(s);
  if (!m) return null;
  const day = +m[1]!, mon = +m[2]!;
  if (m[3]) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], mon, day);
  const from = todayIso();
  const year = +from.slice(0, 4);
  const iso = valid(year, mon, day);
  if (iso && iso >= from) return iso;
  return valid(year + 1, mon, day);
}
