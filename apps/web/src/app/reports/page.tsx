"use client";

import { Trans, useTranslation } from "react-i18next";
import { AppHeader } from "@/components/app-header";
import { PAGE } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useHandleReport, useOpenReports, type OpenReport } from "@/lib/queries";

/**
 * Reported posts (3.B, decision 2026-12-21). The admin sees only the reported post –
 * not the case it is in – and everything done here is logged.
 */
export default function ReportsPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const reports = useOpenReports();
  const rows = reports.data ?? [];

  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <h1 className="text-xl font-semibold">{t("reports.title")}</h1>
        <p className="mt-1 text-sm text-zinc-500">{t("reports.intro")}</p>

        {reports.isLoading && <p className="mt-6 text-sm text-zinc-500">{t("common.loading")}</p>}
        {reports.isError && <p className="mt-6 text-sm text-red-600">{errorText(reports.error)}</p>}
        {reports.isSuccess && rows.length === 0 && (
          <p className="mt-6 text-sm text-zinc-500">{t("reports.empty")}</p>
        )}

        <ul className="mt-6 space-y-4">
          {rows.map((r) => <Report key={r.event_id} r={r} />)}
        </ul>
      </main>
    </>
  );
}

function Report({ r }: { r: OpenReport }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const handle = useHandleReport();

  function remove() {
    if (window.confirm(t("reports.confirmRemove"))) {
      handle.mutate({ eventId: r.event_id, action: "remove" });
    }
  }
  function purge() {
    const reason = window.prompt(t("thread.purgePrompt"));
    if (reason !== null) handle.mutate({ eventId: r.event_id, action: "purge", reason });
  }
  function dismiss() {
    handle.mutate({ eventId: r.event_id, action: "dismiss" });
  }

  return (
    <li className="rounded-lg border border-zinc-300 bg-white p-4 shadow-sm">
      <p className="text-xs text-zinc-500">
        {t("reports.writtenBy", {
          org: r.org_name,
          author: r.author_name ?? t("common.deletedUser"),
          when: format.dateTime(r.written_at),
        })}
        {r.edited_at && t("reports.editedSuffix")}
      </p>
      <p className="mt-2 whitespace-pre-wrap rounded-md bg-zinc-50 p-3 text-sm">{r.content_text}</p>

      <ul className="mt-3 space-y-1 text-xs text-zinc-600">
        {r.reports.map((x, i) => (
          <li key={i}>
            <Trans
              i18nKey="reports.reportedBy"
              values={{ by: x.by ?? t("common.deletedUser"), when: format.dateTime(x.at), reason: x.reason }}
              components={{ b: <span className="font-medium" /> }}
            />
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        <button onClick={remove} disabled={handle.isPending}
          className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50">
          {t("reports.remove")}
        </button>
        <button onClick={purge} disabled={handle.isPending}
          className="rounded-md border border-red-300 px-3 py-1 text-red-700 disabled:opacity-50">
          {t("reports.purge")}
        </button>
        <button onClick={dismiss} disabled={handle.isPending}
          className="rounded-md px-3 py-1 text-zinc-600 hover:text-zinc-900 disabled:opacity-50">
          {t("reports.dismiss")}
        </button>
      </div>
      {handle.isError && <p className="mt-2 text-sm text-red-600">{errorText(handle.error)}</p>}
    </li>
  );
}
