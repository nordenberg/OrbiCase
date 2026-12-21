"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { normalizeCaseTitle, statusLabel, type InboxItem } from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { useCreateCase, useInbox, useUpdateInboxItem } from "@/lib/queries";

export default function InboxPage() {
  const router = useRouter();
  const inbox = useInbox();
  const createCase = useCreateCase();
  const updateItem = useUpdateInboxItem();
  const [title, setTitle] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rows = inbox.data ?? [];

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const t = normalizeCaseTitle(title);
    if (!t) return;
    createCase.mutate({ id: crypto.randomUUID(), title: t });
    setTitle("");
    setSelected(0);
  }

  // Kortkommandon (3.A): J/K flytta, Enter öppna, E klar, C nytt ärende.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) {
        if (e.key === "Escape") target.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const row = rows[selected];
      switch (e.key.toLowerCase()) {
        case "j": setSelected((s) => Math.min(s + 1, rows.length - 1)); break;
        case "k": setSelected((s) => Math.max(s - 1, 0)); break;
        case "enter": if (row) router.push(`/cases/${row.case_id}`); break;
        case "e":
          if (row) updateItem.mutate({ case_origin: row.case_origin, case_id: row.case_id, inbox_state: "done" });
          break;
        case "c": e.preventDefault(); inputRef.current?.focus(); break;
        default: return;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selected, router, updateItem]);

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <h1 className="mb-4 text-lg font-semibold">Inkorg</h1>

        <form onSubmit={onCreate} className="mb-4">
          <input
            ref={inputRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nytt ärende – skriv en rubrik och tryck Enter"
            maxLength={500}
            className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 outline-none focus:border-zinc-900"
          />
        </form>
        {createCase.isError && (
          <p className="mb-4 text-sm text-red-600">Ärendet kunde inte sparas: {createCase.error.message}</p>
        )}

        {inbox.isPending && <p className="text-sm text-zinc-500">Hämtar…</p>}
        {inbox.isError && <p className="text-sm text-red-600">Kunde inte hämta inkorgen: {inbox.error.message}</p>}
        {inbox.isSuccess && rows.length === 0 && (
          <p className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500">
            Inkorgen är tom. Skriv en rubrik ovan för att skapa ditt första ärende.
          </p>
        )}

        <ul className="divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white">
          {rows.map((row, i) => (
            <InboxRow key={row.case_id} row={row} selected={i === selected} onSelect={() => setSelected(i)} />
          ))}
        </ul>

        <p className="mt-4 text-xs text-zinc-400">
          Kortkommandon: <kbd>J</kbd>/<kbd>K</kbd> flytta · <kbd>Enter</kbd> öppna · <kbd>E</kbd> klar · <kbd>C</kbd> nytt ärende
        </p>
      </main>
    </>
  );
}

function InboxRow({ row, selected, onSelect }: { row: InboxItem; selected: boolean; onSelect: () => void }) {
  const path = row.project_path?.filter((t) => t !== row.case_title).join(" › ");
  return (
    <li className={selected ? "bg-zinc-100" : ""} onMouseEnter={onSelect}>
      <Link href={`/cases/${row.case_id}`} className="flex items-center gap-3 px-4 py-3">
        <span className={`h-2 w-2 shrink-0 rounded-full ${row.is_unread ? "bg-blue-600" : "bg-transparent"}`} />
        <span className="min-w-0 flex-1">
          {path && <span className="mr-2 text-xs text-zinc-500">{path} ›</span>}
          <span className={row.is_unread ? "font-semibold" : ""}>{row.case_title ?? "(ärende i annan region)"}</span>
        </span>
        <span className="shrink-0 text-xs text-zinc-500">{statusLabel(row.case_status, row.case_kind)}</span>
        <span className="w-20 shrink-0 text-right text-xs text-zinc-400">{relativeTime(row.last_activity_at)}</span>
      </Link>
    </li>
  );
}

function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "nyss";
  if (diff < 3600) return `${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h`;
  return new Date(iso).toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
}
