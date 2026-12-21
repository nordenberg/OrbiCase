// UI languages (decision 2026-12-21): all user-facing text lives in these catalogs,
// never in components. Shared by web, the mobile app and the worker (emails).
import i18next, { type i18n } from "i18next";
import { sv } from "./sv";
import { en } from "./en";

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
/** The shape every language must have: the keys of the Swedish source catalog. */
export type Messages = Widen<typeof sv>;

export const LOCALES = ["sv", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "sv";

export const catalogs = { sv, en } as const;

/** BCP 47 tag for dates and numbers (Intl). */
export const INTL_LOCALE: Record<Locale, string> = { sv: "sv-SE", en: "en-GB" };

export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);

/** First supported language among the candidates (e.g. navigator.languages), else the default. */
export function pickLocale(candidates: readonly (string | null | undefined)[]): Locale {
  for (const c of candidates) {
    const base = c?.toLowerCase().split("-")[0];
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

/**
 * Which language applies (decision 2026-12-21): the user's own choice, else their
 * organization's default (personal workspaces have none), else the browser's language.
 */
export function resolveLocale(p: {
  chosen?: string | null;
  orgDefault?: string | null;
  browser: readonly (string | null | undefined)[];
}): Locale {
  if (isLocale(p.chosen)) return p.chosen;
  if (isLocale(p.orgDefault)) return p.orgDefault;
  return pickLocale(p.browser);
}

/** A ready, synchronously initialised i18next instance for one language. */
export function createI18n(locale: Locale): i18n {
  const instance = i18next.createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: DEFAULT_LOCALE,
    resources: { sv: { translation: sv }, en: { translation: en } },
    interpolation: { escapeValue: false }, // React escapes
    initAsync: false,
    returnNull: false,
  });
  return instance;
}

/**
 * Translation key for an error. The database raises short codes ("event_not_found",
 * see supabase/migrations); Postgres permission and check errors get general texts.
 */
export function errorKey(err: { message?: string; code?: string } | null | undefined): keyof Messages["errors"] {
  const msg = err?.message ?? "";
  if (msg in sv.errors) return msg as keyof Messages["errors"];
  if (err?.code === "42501") return "forbidden";
  if (err?.code === "23514" || err?.code === "22P02") return "invalid";
  return "generic";
}
