"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { addDays, isoWeek, mondayOf, todayIso } from "@orbicase/shared";
import { useFormat } from "@/lib/i18n";

/**
 * A date picker with one tab stop (decision 2026-12-28): the date shows as before, and the field
 * itself is the picker – the browser's date input stops at day, month and year and its calendar
 * shows no weeks. Space, Arrow down or a click unfolds a calendar with week numbers; in it the
 * arrows move a day/week, Page up/down a month, Enter picks, Escape closes. Closed, Enter is
 * passed on to onKeyDown (in the inbox it creates the case). Value: YYYY-MM-DD or "".
 */
export function DateField({ value, onChange, onKeyDown, label, className = "" }: {
  value: string; onChange: (iso: string) => void; onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void;
  label: string; className?: string;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [cursor, setCursor] = useState<string | null>(null);  // the day the keyboard is on; null = closed
  const box = useRef<HTMLSpanElement>(null);
  const open = cursor !== null;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setCursor(null); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const pick = (iso: string) => { onChange(iso); setCursor(null); };

  function key(e: KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      if (e.key === " " || e.key === "ArrowDown") { e.preventDefault(); setCursor(value || todayIso()); return; }
      onKeyDown?.(e);
      return;
    }
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in step) { e.preventDefault(); setCursor(addDays(cursor, step[e.key]!)); return; }
    if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); setCursor(addMonths(cursor, e.key === "PageUp" ? -1 : 1)); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(cursor); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setCursor(null); return; }
    if (e.key === "Tab") setCursor(null);
  }

  return (
    <span ref={box} className="relative inline-flex">
      <button type="button" onClick={() => setCursor(open ? null : value || todayIso())} onKeyDown={key}
        aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open}
        className={`flex items-center justify-between gap-2 text-left tabular-nums ${className}`}>
        <span className={value ? "" : "text-zinc-400"}>{value ? format.dateNumeric(value) : t("dateField.none")}</span>
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-zinc-500" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="3" width="12" height="11" rx="1.5" /><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
        </svg>
      </button>
      {open && <Calendar value={value} cursor={cursor} onCursor={setCursor} onPick={pick} />}
    </span>
  );
}

function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** A month, Monday first, with the ISO week number in front of each row. For the mouse; the field keeps the focus. */
function Calendar({ value, cursor, onCursor, onPick }: {
  value: string; cursor: string; onCursor: (iso: string) => void; onPick: (iso: string) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const today = todayIso();
  const month = `${cursor.slice(0, 7)}-01`;
  const start = mondayOf(month);
  const rows = Array.from({ length: 6 }, (_, w) => addDays(start, w * 7))
    .filter((mon, i) => i === 0 || mon.slice(0, 7) <= month.slice(0, 7));
  const nav = "rounded px-2 text-zinc-600 hover:bg-zinc-100";
  return (
    <div role="dialog" aria-label={format.monthYear(month)}
      className="absolute left-0 top-full z-50 mt-1 w-72 rounded-lg border border-zinc-300 bg-white p-2 text-sm shadow-lg"
      onMouseDown={(e) => e.preventDefault()}>
      <div className="mb-1 flex items-center justify-between">
        <button type="button" tabIndex={-1} onClick={() => onCursor(addMonths(cursor, -1))} className={nav} aria-label={t("dateField.previous")}>‹</button>
        <span className="font-medium capitalize">{format.monthYear(month)}</span>
        <button type="button" tabIndex={-1} onClick={() => onCursor(addMonths(cursor, 1))} className={nav} aria-label={t("dateField.next")}>›</button>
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
                const look = d === value ? "bg-zinc-900 text-white"
                  : d === cursor ? "bg-blue-100 text-blue-900"
                  : d === today ? "ring-1 ring-blue-500" : "hover:bg-zinc-100";
                return (
                  <td key={d} className="p-0.5">
                    <button type="button" tabIndex={-1} onClick={() => onPick(d)}
                      className={`h-7 w-7 rounded ${look} ${d === cursor && d !== value ? "ring-1 ring-blue-500" : ""} ${other && d !== value ? "text-zinc-300" : i >= 5 && d !== value ? "text-zinc-500" : ""}`}>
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
