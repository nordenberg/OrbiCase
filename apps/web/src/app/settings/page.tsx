"use client";

import { useTranslation } from "react-i18next";
import { isLocale, LOCALES, pickLocale } from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import Link from "next/link";
import { ProfileCard } from "@/components/profile-card";
import { OrgInvitations } from "@/components/org-invitations";
import { AddressesCard } from "@/components/addresses-card";
import { EmployersCard } from "@/components/employers-card";
import { Card, PAGE } from "@/components/ui";
import { browserLanguages, setLocale, useErrorText } from "@/lib/i18n";
import {
  NOTIFY_MODES, useMe, useMyAdminOrgs, useMyLocale, useNotifyMode, usePlanningEnabled, useSaveLocale, useSaveNotifyMode,
  useSavePlanningEnabled, useSetOrgLocale,
  type NotifyMode,
} from "@/lib/queries";

const NOTIFY_LABEL = { batched: "settings.notifyBatched", daily: "settings.notifyDaily", off: "settings.notifyOff" } as const;

/** Settings (decisions 2026-12-21, 2026-12-25, 2026-12-26): my language, my email notifications, planning on/off, and the default language of organizations I administer. */
export default function SettingsPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const mine = useMyLocale(me);
  const save = useSaveLocale(me);
  const orgs = useMyAdminOrgs(me);
  const setOrgLocale = useSetOrgLocale(me);
  const notify = useNotifyMode(me);
  const saveNotify = useSaveNotifyMode(me);
  const planning = usePlanningEnabled(me);
  const savePlanning = useSavePlanningEnabled(me);

  // What "no own choice" means for me right now: the organization's default, else the browser.
  const fallback = isLocale(mine.data?.orgDefault)
    ? t("settings.orgDefaultOption", { lang: t(`languages.${mine.data.orgDefault}`) })
    : t("settings.browserOption", { lang: t(`languages.${pickLocale(typeof navigator === "undefined" ? [] : browserLanguages())}`) });

  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <h1 className="text-xl font-semibold">{t("settings.title")}</h1>

        <OrgInvitations className="mt-6" />
        <ProfileCard me={me} />
        <AddressesCard me={me} />
        {me && <EmployersCard me={me} />}

        <Card title={t("settings.myLanguage")} className="mt-4">
          <p className="text-sm text-zinc-500">{t("settings.myLanguageHelp")}</p>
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
        </Card>

        <Card title={t("settings.notifications")} className="mt-4">
          <p className="text-sm text-zinc-500">{t("settings.notificationsHelp")}</p>
          {notify.isSuccess && (
            <select
              value={notify.data}
              onChange={(e) => saveNotify.mutate(e.target.value as NotifyMode)}
              className="mt-2 rounded-md border border-zinc-300 px-2 py-1 text-sm"
            >
              {NOTIFY_MODES.map((m) => (
                <option key={m} value={m}>{t(NOTIFY_LABEL[m])}</option>
              ))}
            </select>
          )}
          {(notify.isError || saveNotify.isError) && (
            <p className="mt-2 text-sm text-red-600">{errorText(notify.error ?? saveNotify.error)}</p>
          )}
        </Card>

        <Card title={t("settings.planning")} className="mt-4">
          <p className="text-sm text-zinc-500">{t("settings.planningHelp")}</p>
          {planning.isSuccess && (
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={planning.data} onChange={(e) => savePlanning.mutate(e.target.checked)} />
              {t("settings.planningOn")}
            </label>
          )}
          {(planning.isError || savePlanning.isError) && (
            <p className="mt-2 text-sm text-red-600">{errorText(planning.error ?? savePlanning.error)}</p>
          )}
        </Card>

        {(orgs.data?.length ?? 0) > 0 && (
          <Card title={t("settings.orgLanguage")} className="mt-4">
            <p className="text-sm text-zinc-500">{t("settings.orgLanguageHelp")}</p>
            <ul className="mt-2 space-y-2">
              {orgs.data!.map((o) => (
                <li key={o.id} className="flex items-center gap-3 text-sm">
                  <span className="min-w-40">{o.name}</span>
                  <Link href={`/org/${o.id}`} className="text-xs text-sky-700 hover:underline">{t("org.members")}</Link>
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
          </Card>
        )}
      </main>
    </>
  );
}
