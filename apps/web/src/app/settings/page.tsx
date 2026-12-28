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
import { OrgRelation } from "@/components/org-relation";
import { FocusFactorField } from "@/components/focus-factor";
import { browserLanguages, setLocale, useErrorText } from "@/lib/i18n";
import {
  NOTIFY_MODES, useMe, useMyOrgs, useMyLocale, useNotifyMode, usePlanningEnabled, useSaveLocale, useSaveNotifyMode,
  useSavePlanningEnabled,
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
  const orgs = useMyOrgs(me);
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
          <FocusFactorField me={me} />
          {(planning.isError || savePlanning.isError) && (
            <p className="mt-2 text-sm text-red-600">{errorText(planning.error ?? savePlanning.error)}</p>
          )}
        </Card>

        {(orgs.data?.length ?? 0) > 0 && (
          <Card title={t("settings.organizations")} className="mt-4">
            <p className="text-sm text-zinc-500">{t("settings.organizationsHelp")}</p>
            <ul className="mt-2 divide-y divide-zinc-100">
              {orgs.data!.map((o) => (
                <li key={`${o.kind}:${o.id}`} className="flex flex-wrap items-baseline gap-x-2 py-2 text-sm">
                  {o.kind === "proposal"
                    ? <span className="font-medium">{o.name}</span>
                    : <Link href={`/org/${o.id}`} className="font-medium text-sky-700 hover:underline">{o.kind === "managed" ? `${o.name}*` : o.name}</Link>}
                  <OrgRelation org={o} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </main>
    </>
  );
}
