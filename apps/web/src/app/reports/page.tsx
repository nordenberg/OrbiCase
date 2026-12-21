"use client";

import { AppHeader } from "@/components/app-header";
import { useHandleReport, useOpenReports, type OpenReport } from "@/lib/queries";

const when = (iso: string) => new Date(iso).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });

/**
 * Anmälda inlägg (3.B, beslut 2026-12-21). Administratören ser bara inlägget
 * som anmälts – inte ärendet det står i – och allt som görs här loggas.
 */
export default function ReportsPage() {
  const reports = useOpenReports();
  const rows = reports.data ?? [];

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <h1 className="text-xl font-semibold">Anmälda inlägg</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Du ser bara inlägg som någon i ärendet har anmält, inte resten av ärendet. Allt du gör här loggas.
        </p>

        {reports.isLoading && <p className="mt-6 text-sm text-zinc-500">Hämtar…</p>}
        {reports.isError && <p className="mt-6 text-sm text-red-600">{reports.error.message}</p>}
        {reports.isSuccess && rows.length === 0 && (
          <p className="mt-6 text-sm text-zinc-500">Inga anmälningar att hantera.</p>
        )}

        <ul className="mt-6 space-y-4">
          {rows.map((r) => <Report key={r.event_id} r={r} />)}
        </ul>
      </main>
    </>
  );
}

function Report({ r }: { r: OpenReport }) {
  const handle = useHandleReport();

  function remove() {
    if (window.confirm("Ta bort inlägget? Deltagarna ser att det togs bort, och texten sparas i historiken.")) {
      handle.mutate({ eventId: r.event_id, action: "remove" });
    }
  }
  function purge() {
    const reason = window.prompt(
      "Radera permanent: texten tas bort för gott, även ur historiken. Det loggas att du gjorde det.\n\nAnge orsak (t.ex. personuppgifter):",
    );
    if (reason !== null) handle.mutate({ eventId: r.event_id, action: "purge", reason });
  }
  function dismiss() {
    handle.mutate({ eventId: r.event_id, action: "dismiss" });
  }

  return (
    <li className="rounded-lg border border-zinc-200 bg-white p-4">
      <p className="text-xs text-zinc-500">
        {r.org_name} · skrivet av {r.author_name} {when(r.written_at)}
        {r.edited_at && " · (redigerat)"}
      </p>
      <p className="mt-2 whitespace-pre-wrap rounded-md bg-zinc-50 p-3 text-sm">{r.content_text}</p>

      <ul className="mt-3 space-y-1 text-xs text-zinc-600">
        {r.reports.map((x, i) => (
          <li key={i}>
            <span className="font-medium">{x.by}</span> anmälde {when(x.at)}: {x.reason}
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        <button onClick={remove} disabled={handle.isPending}
          className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50">
          Ta bort inlägget
        </button>
        <button onClick={purge} disabled={handle.isPending}
          className="rounded-md border border-red-300 px-3 py-1 text-red-700 disabled:opacity-50">
          Radera permanent
        </button>
        <button onClick={dismiss} disabled={handle.isPending}
          className="rounded-md px-3 py-1 text-zinc-600 hover:text-zinc-900 disabled:opacity-50">
          Avvisa anmälan
        </button>
      </div>
      {handle.isError && <p className="mt-2 text-sm text-red-600">{handle.error.message}</p>}
    </li>
  );
}
