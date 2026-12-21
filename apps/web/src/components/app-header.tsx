"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { isLocale, LOCALES } from "@orbicase/shared";
import { getSupabase } from "@/lib/supabase/client";
import { setLocale, useLocale } from "@/lib/i18n";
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
    <header className="border-b border-zinc-200 bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href="/inbox" className="font-semibold">OrbiCase</Link>
        <div className="flex items-center gap-4 text-sm">
          {reportCount > 0 && (
            <Link href="/reports" className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-800 hover:bg-amber-200">
              {t("header.reports", { count: reportCount })}
            </Link>
          )}
          <LanguagePicker />
          <button onClick={signOut} className="text-zinc-500 hover:text-zinc-900">
            {t("header.signOut")}
          </button>
        </div>
      </div>
    </header>
  );
}

export function LanguagePicker() {
  const { t } = useTranslation();
  const locale = useLocale();
  const save = useSaveLocale(useMe().data);
  return (
    <select
      value={locale}
      onChange={(e) => {
        if (!isLocale(e.target.value)) return;
        setLocale(e.target.value);
        save.mutate(e.target.value);
      }}
      aria-label={t("header.language")}
      className="rounded-md bg-transparent text-zinc-500 hover:text-zinc-900"
    >
      {LOCALES.map((l) => (
        <option key={l} value={l}>{t(`languages.${l}`)}</option>
      ))}
    </select>
  );
}
