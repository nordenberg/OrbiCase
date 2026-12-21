"use client";

import Link from "next/link";
import { PAGE } from "@/components/ui";
import { Logo } from "@/components/logo";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { isLocale, LOCALES } from "@orbicase/shared";
import { getSupabase } from "@/lib/supabase/client";
import { setLocale, setPendingChoice, useLocale } from "@/lib/i18n";
import { useMe, useOpenReportCount, useSaveLocale } from "@/lib/queries";

export function AppHeader() {
  const router = useRouter();
  const { t } = useTranslation();
  const reportCount = useOpenReportCount().data ?? 0;
  async function signOut() {
    await getSupabase().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <header className="bg-zinc-900 text-zinc-100">
      <div className={`${PAGE} flex items-center justify-between py-3`}>
        <Link href="/inbox" aria-label="OrbiCase" className="rounded-md hover:opacity-90"><Logo /></Link>
        <div className="flex items-center gap-4 text-sm">
          {reportCount > 0 && (
            <Link href="/reports" className="rounded-full bg-amber-400 px-2.5 py-0.5 font-medium text-zinc-900 hover:bg-amber-300">
              {t("header.reports", { count: reportCount })}
            </Link>
          )}
          <LanguagePicker tone="dark" />
          <Link href="/settings" className="text-zinc-300 hover:text-white">
            {t("header.settings")}
          </Link>
          <button onClick={signOut} className="text-zinc-300 hover:text-white">
            {t("header.signOut")}
          </button>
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
