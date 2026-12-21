"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { statusLabel } from "@orbicase/shared";
import { useCase, useUpdateInboxItem } from "@/lib/queries";

export function CaseView() {
  const { id } = useParams<{ id: string }>();
  const query = useCase(id);
  const c = query.data;
  const markRead = useUpdateInboxItem().mutate;

  // Att öppna ärendet markerar min inkorgsrad som läst.
  useEffect(() => {
    if (c) markRead({ case_id: c.id, is_unread: false });
  }, [c, markRead]);

  return (
    <>
      <main className="mx-auto max-w-4xl px-4 py-6">
        <Link href="/inbox" className="text-sm text-zinc-500 hover:text-zinc-900">← Inkorg</Link>

        {query.isPending && <p className="mt-6 text-sm text-zinc-500">Hämtar…</p>}
        {query.isError && <p className="mt-6 text-sm text-red-600">Kunde inte hämta ärendet: {query.error.message}</p>}
        {query.isSuccess && !c && (
          <p className="mt-6 text-sm text-zinc-500">Ärendet finns inte, eller så har du inte åtkomst till det.</p>
        )}

        {c && (
          <article className="mt-4 rounded-lg border border-zinc-200 bg-white p-6">
            <div className="flex items-start justify-between gap-4">
              <h1 className="text-2xl font-semibold">{c.title}</h1>
              <span className="shrink-0 rounded-full bg-zinc-100 px-3 py-1 text-xs">{statusLabel(c.status, c.kind)}</span>
            </div>
            <p className="mt-2 text-xs text-zinc-400">
              Skapat {new Date(c.created_at).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" })}
            </p>
            <p className="mt-6 text-sm text-zinc-500">
              Beskrivning, underärenden och tråd kommer i nästa steg.
            </p>
          </article>
        )}
      </main>
    </>
  );
}
