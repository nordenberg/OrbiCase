"use client";

// UI language in the browser (decision 2026-12-21). The texts live in
// packages/shared/src/i18n; components only use keys via useTranslation().
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import {
  createI18n, DEFAULT_LOCALE, errorKey, INTL_LOCALE, isLocale, LOCALES, pickLocale, type Locale,
} from "@orbicase/shared";

const instances = Object.fromEntries(LOCALES.map((l) => [l, createI18n(l)])) as Record<Locale, ReturnType<typeof createI18n>>;

// Which language applies is decided by resolveLocale (own choice → organization → browser);
// see LocaleSync in app/providers.tsx. The browser keeps the language in use so the next
// visit starts in it right away, and a choice made before signing in until it can be saved.
const KEY = "orbicase.locale";
const PENDING_KEY = "orbicase.locale.chosen";
const listeners = new Set<() => void>();

export const browserLanguages = () => navigator.languages ?? [navigator.language];

function readLocale(): Locale {
  const saved = localStorage.getItem(KEY);
  return isLocale(saved) ? saved : pickLocale(browserLanguages());
}

/** Switch the UI language on this device (does not save a choice on the user). */
export function setLocale(locale: Locale) {
  if (localStorage.getItem(KEY) === locale) return;
  localStorage.setItem(KEY, locale);
  listeners.forEach((l) => l());
}

/** Remember a choice made while signed out; it is saved on the user after sign-in. */
export function setPendingChoice(locale: Locale) {
  localStorage.setItem(PENDING_KEY, locale);
}

/** The pending choice, if any, removed from the browser. */
export function takePendingChoice(): Locale | null {
  const v = localStorage.getItem(PENDING_KEY);
  localStorage.removeItem(PENDING_KEY);
  return isLocale(v) ? v : null;
}

/** The current UI language. The server render uses the default; the browser switches right after. */
export function useLocale(): Locale {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    readLocale,
    () => DEFAULT_LOCALE,
  );
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <I18nextProvider i18n={instances[locale]}>{children}</I18nextProvider>;
}

/** Dates, times and relative times in the user's language. */
export function useFormat() {
  const { t, i18n } = useTranslation();
  const tag = INTL_LOCALE[isLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE];
  return {
    fileSize: (bytes: number) => {
      const units = ["B", "kB", "MB", "GB"];
      let v = bytes;
      let i = 0;
      while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
      return `${new Intl.NumberFormat(tag, { maximumFractionDigits: i === 0 ? 0 : 1 }).format(v)} ${units[i]}`;
    },
    // A date-only value (YYYY-MM-DD) is a calendar day, not UTC midnight: read it in local time.
    date: (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00`) : new Date(iso))
      .toLocaleDateString(tag, { day: "numeric", month: "short" }),
    /** A calendar day in numbers, as the browser's date field shows it: "2027-01-12" / "01/12/2027". */
    dateNumeric: (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString(tag, { year: "numeric", month: "2-digit", day: "2-digit" }),
    /** Month and year of a calendar day: "januari 2027". */
    monthYear: (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString(tag, { month: "long", year: "numeric" }),
    /** Short weekday of a calendar day: "mån" / "Mon". */
    weekday: (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString(tag, { weekday: "short" }),
    /** The decimal separator of the user's language, for number fields. */
    decimal: ((1.5).toLocaleString(tag).includes(",") ? "," : ".") as "," | ".",
    /** Minutes as hours in the user's number format (1,5 / 1.5). */
    hours: (minutes: number) => (minutes / 60).toLocaleString(tag, { maximumFractionDigits: 1 }),
    /** Whole hours for planning margins. What is short: to the nearest hour but at least 1; what is to spare rounds down – never promise time that is not there. */
    hoursUp: (minutes: number) => (minutes > 0 ? Math.max(1, Math.round(minutes / 60)) : 0).toLocaleString(tag),
    hoursDown: (minutes: number) => Math.floor(minutes / 60 + 1e-9).toLocaleString(tag),
    dateTime: (iso: string) => new Date(iso).toLocaleString(tag, { dateStyle: "short", timeStyle: "short" }),
    dateTimeLong: (iso: string) => new Date(iso).toLocaleString(tag, { dateStyle: "medium", timeStyle: "short" }),
    relative: (iso: string) => {
      const diff = (Date.now() - new Date(iso).getTime()) / 1000;
      if (diff < 60) return t("time.justNow");
      if (diff < 3600) return t("time.minutes", { count: Math.floor(diff / 60) });
      if (diff < 86400) return t("time.hours", { count: Math.floor(diff / 3600) });
      return new Date(iso).toLocaleDateString(tag, { day: "numeric", month: "short" });
    },
  };
}

/** An error (from the database or the network) as text in the user's language. */
export function useErrorText() {
  const { t } = useTranslation();
  const format = useFormat();
  // A database error may name a day in its detail (e.g. engagement_exceeds_schedule): {{day}}.
  return (err: { message?: string; code?: string; details?: string } | null | undefined) => {
    const day = typeof err?.details === "string" && /^\d{4}-\d{2}-\d{2}$/.test(err.details)
      ? `${format.weekday(err.details)} ${format.date(err.details)}` : "";
    return t(`errors.${errorKey(err)}`, { detail: err?.message ?? "", day });
  };
}
