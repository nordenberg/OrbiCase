"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  flattenInboxGroups, groupInbox, normalizeCaseTitle, statusLabel, type InboxGroup, type InboxItem,
} from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { useCreateCase, useInbox, useUpdateInboxItem, type InboxView } from "@/lib/queries";

const UNDO_MS = 6000;

export default function InboxPage() {
  const router = useRouter();
  const [view, setView] = useState<InboxView>("inbox");
  const inbox = useInbox(view);
  const createCase = useCreateCase();
  const updateItem = useUpdateInboxItem();
  const [title, setTitle] = useState("");
  const [selectedRaw, setSelected] = useState(0);
  const [undo, setUndo] = useState<InboxItem | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Grupperat per huvudärende (3.A). rows = raderna i visningsordning, för J/K.
  const groups = groupInbox(inbox.data ?? []);
  const rows = flattenInboxGroups(groups);
  // Håll markeringen inom listan när rader försvinner.
  const selected = Math.min(selectedRaw, Math.max(rows.length - 1, 0));

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const t = normalizeCaseTitle(title);
    if (!t) return;
    createCase.mutate({ id: crypto.randomUUID(), title: t });
    setTitle("");
    setSelected(0);
  }

  /** E i inkorgen: klar (med Ångra). E under Klara: tillbaka till inkorgen. */
  function toggleDone(row: InboxItem) {
    const toDone = row.inbox_state === "inbox";
    updateItem.mutate({ case_origin: row.case_origin, case_id: row.case_id, inbox_state: toDone ? "done" : "inbox" });
    setUndo(toDone ? row : null);
  }

  function undoDone() {
    if (!undo) return;
    updateItem.mutate({ case_origin: undo.case_origin, case_id: undo.case_id, inbox_state: "inbox" });
    setUndo(null);
  }

  function switchView(v: InboxView) {
    setView(v);
    setSelected(0);
    setUndo(null);
  }

  // Ångra-rutan försvinner efter några sekunder.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  // Kortkommandon (3.A): J/K flytta, Enter öppna, E klar/tillbaka, C nytt ärende, Z ångra.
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
        case "j": setSelected(Math.min(selected + 1, rows.length - 1)); break;
        case "k": setSelected(Math.max(selected - 1, 0)); break;
        case "enter": if (row) router.push(`/cases/${row.case_id}`); break;
        case "e": if (row) toggleDone(row); break;
        case "z": undoDone(); break;
        case "c":
          e.preventDefault();
          if (view !== "inbox") switchView("inbox");
          setTimeout(() => inputRef.current?.focus(), 0);
          break;
        default: return;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <nav className="mb-4 flex gap-1 text-sm">
          <Tab active={view === "inbox"} onClick={() => switchView("inbox")}>Inkorg</Tab>
          <Tab active={view === "done"} onClick={() => switchView("done")}>Klara</Tab>
        </nav>

        {view === "inbox" && (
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
        )}
        {view === "done" && (
          <p className="mb-4 text-sm text-zinc-500">
            Ärenden du har markerat som klara. De ligger kvar för övriga deltagare och kommer tillbaka
            till din inkorg av sig själva om något nytt händer.
          </p>
        )}
        {createCase.isError && (
          <p className="mb-4 text-sm text-red-600">Ärendet kunde inte sparas: {createCase.error.message}</p>
        )}

        {inbox.isPending && <p className="text-sm text-zinc-500">Hämtar…</p>}
        {inbox.isError && <p className="text-sm text-red-600">Kunde inte hämta inkorgen: {inbox.error.message}</p>}
        {inbox.isSuccess && rows.length === 0 && (
          <p className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500">
            {view === "inbox"
              ? "Inkorgen är tom. Skriv en rubrik ovan för att skapa ett ärende."
              : "Inget här än. Tryck E på en rad i inkorgen för att markera den som klar."}
          </p>
        )}

        {groups.length > 0 && (
          <div className="space-y-3">
            {groups.map((g) => (
              <GroupBlock
                key={g.rootId}
                group={g}
                selectedId={rows[selected]?.case_id}
                onSelect={(row) => setSelected(rows.indexOf(row))}
                onToggleDone={toggleDone}
              />
            ))}
          </div>
        )}

        <p className="mt-4 text-xs text-zinc-400">
          Kortkommandon (klicka utanför textrutan först): <kbd>J</kbd>/<kbd>K</kbd> flytta · <kbd>Enter</kbd> öppna ·{" "}
          <kbd>E</kbd> {view === "inbox" ? "klar" : "tillbaka till inkorgen"} · <kbd>Z</kbd> ångra · <kbd>C</kbd> nytt ärende
        </p>
      </main>

      {undo && (
        <div className="fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-4 rounded-lg bg-zinc-900 px-4 py-3 text-sm text-white shadow-lg">
          <span>”{undo.case_title}” markerat som klart</span>
          <button onClick={undoDone} className="font-semibold text-blue-300 hover:text-blue-200">
            Ångra
          </button>
        </div>
      )}
    </>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 ${active ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-200"}`}
    >
      {children}
    </button>
  );
}

/** Ett huvudärende med mina underärenden indragna under. */
function GroupBlock({
  group, selectedId, onSelect, onToggleDone,
}: {
  group: InboxGroup;
  selectedId: string | undefined;
  onSelect: (row: InboxItem) => void;
  onToggleDone: (row: InboxItem) => void;
}) {
  const row = (r: InboxItem, child: boolean) => (
    <InboxRow
      key={r.case_id}
      row={r}
      child={child}
      selected={r.case_id === selectedId}
      onSelect={() => onSelect(r)}
      onToggleDone={() => onToggleDone(r)}
    />
  );
  return (
    <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">
      {group.rootRow ? (
        row(group.rootRow, false)
      ) : (
        // Jag är bara med i underärenden: huvudärendets rubrik utan länk (som i sökvägen, 3.B).
        <li className="px-4 py-2 text-sm text-zinc-500" title="Du är inte själv med i huvudärendet">
          {group.rootTitle ?? "(huvudärende i annan region)"}
        </li>
      )}
      {group.children.map((c) => row(c, true))}
    </ul>
  );
}

function InboxRow({
  row, child, selected, onSelect, onToggleDone,
}: { row: InboxItem; child: boolean; selected: boolean; onSelect: () => void; onToggleDone: () => void }) {
  // Rubrikerna mellan huvudärendet och ärendet (huvudärendet syns redan överst i gruppen).
  const path = child ? (row.path_titles ?? []).slice(1).join(" › ") : "";
  const isDone = row.inbox_state === "done";
  return (
    <li className={`group flex items-center ${selected ? "bg-zinc-100" : ""}`} onMouseEnter={onSelect}>
      <Link
        href={`/cases/${row.case_id}`}
        className={`flex min-w-0 flex-1 items-center gap-3 py-3 pr-4 ${child ? "pl-10 text-sm" : "pl-4"}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${row.is_unread ? "bg-blue-600" : "bg-transparent"}`} />
        <span className="min-w-0 flex-1 truncate">
          {path && <span className="mr-2 text-xs text-zinc-500">{path} ›</span>}
          <span className={row.is_unread ? "font-semibold" : ""}>{row.case_title ?? "(ärende i annan region)"}</span>
        </span>
        <span className="shrink-0 text-xs text-zinc-500">{statusLabel(row.case_status, row.case_kind)}</span>
        <span className="w-16 shrink-0 text-right text-xs text-zinc-400">{relativeTime(row.last_activity_at)}</span>
      </Link>
      <button
        onClick={onToggleDone}
        title={isDone ? "Tillbaka till inkorgen (E)" : "Markera som klar (E)"}
        className="mr-3 shrink-0 rounded-md px-2 py-1 text-xs text-zinc-500 opacity-0 hover:bg-zinc-200 hover:text-zinc-900 group-hover:opacity-100 focus:opacity-100"
      >
        {isDone ? "↩ Till inkorgen" : "✓ Klar"}
      </button>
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
