"use client";

import Link from "next/link";
import { PAGE } from "@/components/ui";
import { Logo } from "@/components/logo";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { isLocale, LOCALES } from "@orbicase/shared";
import { getSupabase } from "@/lib/supabase/client";
import { setLocale, setPendingChoice, useLocale } from "@/lib/i18n";
import { useIsSystemAdmin, useMe, useOpenReportCount, usePlanningEnabled, useSaveLocale } from "@/lib/queries";

/** search=false on the search page, which has its own field. */
export function AppHeader({ search = true }: { search?: boolean } = {}) {
  const router = useRouter();
  const { t } = useTranslation();
  const reportCount = useOpenReportCount().data ?? 0;
  const me = useMe().data;
  const planningOn = usePlanningEnabled(me).data === true;
  const systemAdmin = useIsSystemAdmin(me).data === true;
  async function signOut() {
    await getSupabase().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <header className="bg-zinc-900 text-zinc-100">
      <div className={`${PAGE} flex items-center justify-between py-2`}>
        <Link href="/inbox" aria-label="OrbiCase" className="rounded-md hover:opacity-90"><Logo /></Link>
        <div className="flex items-center gap-4 text-sm">
          {search && <HeaderSearch />}
          {reportCount > 0 && (
            <Link href="/reports" className="rounded-full bg-amber-400 px-2.5 py-0.5 font-medium text-zinc-900 hover:bg-amber-300">
              {t("header.reports", { count: reportCount })}
            </Link>
          )}
          <MainMenu planningOn={planningOn} systemAdmin={systemAdmin} onSignOut={signOut} />
        </div>
      </div>
    </header>
  );
}

export function LanguagePicker({ tone = "light" }: { tone?: "light" | "dark" }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const me = useMe().data;
  const save = useSaveLocale(me);
  return (
    <select
      value={locale}
      onChange={(e) => {
        if (!isLocale(e.target.value)) return;
        // A choice is remembered on the user; signed out, it waits until sign-in.
        setLocale(e.target.value);
        if (me) save.mutate(e.target.value);
        else setPendingChoice(e.target.value);
      }}
      aria-label={t("header.language")}
      className={`rounded-md bg-transparent ${
        tone === "dark" ? "text-zinc-300 hover:text-white [&>option]:text-zinc-900" : "text-zinc-500 hover:text-zinc-900"
      }`}
    >
      {LOCALES.map((l) => (
        <option key={l} value={l}>{t(`languages.${l}`)}</option>
      ))}
    </select>
  );
}

/** Search field (0029): Enter opens the search page; "/" anywhere puts the cursor here. */
function HeaderSearch() {
  const { t } = useTranslation();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        input.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = input.current?.value.trim() ?? "";
    if (!q || !input.current) return;
    input.current.value = ""; // the search page shows it; an old word here would only confuse
    input.current.blur();
    router.push(`/search?q=${encodeURIComponent(q)}`);
  }
  return (
    <form role="search" onSubmit={submit}>
      <input
        ref={input}
        type="search"
        placeholder={t("search.placeholder")}
        title={t("search.shortcut")}
        aria-label={t("search.title")}
        className="w-56 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
      />
    </form>
  );
}

/** Everything but search in one menu behind the ☰ button: pages, language, sign out. */
function MainMenu({ planningOn, systemAdmin, onSignOut }: { planningOn: boolean; systemAdmin: boolean; onSignOut: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", esc); };
  }, [open]);
  const item = "block w-full px-4 py-2 text-left text-sm text-zinc-800 hover:bg-zinc-100";
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu" aria-label={t("header.menu")}
        className="flex h-8 w-8 flex-col items-center justify-center gap-1 rounded-md hover:bg-zinc-800">
        <span className="block h-0.5 w-5 bg-zinc-200" />
        <span className="block h-0.5 w-5 bg-zinc-200" />
        <span className="block h-0.5 w-5 bg-zinc-200" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-lg border border-zinc-200 bg-white py-1 shadow-lg">
          <Link role="menuitem" href="/inbox" className={item} onClick={() => setOpen(false)}>{t("header.inbox")}</Link>
          {planningOn && <Link role="menuitem" href="/planning" className={item} onClick={() => setOpen(false)}>{t("header.planning")}</Link>}
          <Link role="menuitem" href="/settings" className={item} onClick={() => setOpen(false)}>{t("header.settings")}</Link>
          {systemAdmin && <Link role="menuitem" href="/admin" className={item} onClick={() => setOpen(false)}>{t("header.systemAdmin")}</Link>}
          <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-2 text-sm text-zinc-600">
            {t("header.language")}
            <LanguagePicker />
          </div>
          <button role="menuitem" type="button" onClick={onSignOut} className={`${item} border-t border-zinc-100`}>{t("header.signOut")}</button>
        </div>
      )}
    </div>
  );
}
