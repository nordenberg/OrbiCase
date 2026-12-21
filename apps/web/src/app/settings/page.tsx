"use client";

import { useTranslation } from "react-i18next";
import { isLocale, LOCALES, pickLocale } from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { browserLanguages, setLocale, useErrorText } from "@/lib/i18n";
import { useMe, useMyAdminOrgs, useMyLocale, useSaveLocale, useSetOrgLocale } from "@/lib/queries";

/** Settings (decision 2026-12-21): my language, and the default language of organizations I administer. */
export default function SettingsPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const mine = useMyLocale(me);
  const save = useSaveLocale(me);
  const orgs = useMyAdminOrgs(me);
  const setOrgLocale = useSetOrgLocale(me);

  // What "no own choice" means for me right now: the organization's default, else the browser.
  const fallback = isLocale(mine.data?.orgDefault)
    ? t("settings.orgDefaultOption", { lang: t(`languages.${mine.data.orgDefault}`) })
    : t("settings.browserOption", { lang: t(`languages.${pickLocale(typeof navigator === "undefined" ? [] : browserLanguages())}`) });

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <h1 className="text-xl font-semibold">{t("settings.title")}</h1>

        <section className="mt-6">
          <h2 className="font-medium">{t("settings.myLanguage")}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t("settings.myLanguageHelp")}</p>
          {mine.isSuccess && (
            <select
              value={mine.data.chosen ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                if (isLocale(v)) setLocale(v); // instant; LocaleSync applies the fallback when cleared
                save.mutate(isLocale(v) ? v : null);
              }}
              className="mt-2 rounded-md border border-zinc-300 px-2 py-1 text-sm"
            >
              <option value="">{fallback}</option>
              {LOCALES.map((l) => (
                <option key={l} value={l}>{t(`languages.${l}`)}</option>
              ))}
            </select>
          )}
          {save.isError && <p className="mt-2 text-sm text-red-600">{errorText(save.error)}</p>}
        </section>

        {(orgs.data?.length ?? 0) > 0 && (
          <section className="mt-8">
            <h2 className="font-medium">{t("settings.orgLanguage")}</h2>
            <p className="mt-1 text-sm text-zinc-500">{t("settings.orgLanguageHelp")}</p>
            <ul className="mt-2 space-y-2">
              {orgs.data!.map((o) => (
                <li key={o.id} className="flex items-center gap-3 text-sm">
                  <span className="min-w-40">{o.name}</span>
                  <select
                    value={o.locale}
                    onChange={(e) => setOrgLocale.mutate({ orgId: o.id, locale: e.target.value })}
                    className="rounded-md border border-zinc-300 px-2 py-1"
                  >
                    {LOCALES.map((l) => (
                      <option key={l} value={l}>{t(`languages.${l}`)}</option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
            {setOrgLocale.isError && <p className="mt-2 text-sm text-red-600">{errorText(setOrgLocale.error)}</p>}
          </section>
        )}
      </main>
    </>
  );
}
