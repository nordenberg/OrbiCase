"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  flattenInboxTree, inboxList, inboxProjectTree, normalizeCaseTitle, statusLabel,
  type InboxItem, type InboxNode, type InboxView,
} from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { useCreateCase, useInbox, useUpdateInboxItem, type InboxTab } from "@/lib/queries";

const UNDO_MS = 6000;

// Vald vy sparas i webbläsaren så att den står kvar till nästa gång.
const VIEW_KEY = "orbicase.inboxView";
const viewListeners = new Set<() => void>();
function readView(): InboxView {
  return localStorage.getItem(VIEW_KEY) === "project" ? "project" : "list";
}
function writeView(v: InboxView) {
  localStorage.setItem(VIEW_KEY, v);
  viewListeners.forEach((l) => l());
}
function useInboxView(): InboxView {
  return useSyncExternalStore(
    (l) => { viewListeners.add(l); return () => viewListeners.delete(l); },
    readView,
    () => "list",
  );
}

export default function InboxPage() {
  const router = useRouter();
  const [tab, setTab] = useState<InboxTab>("inbox");
  const view = useInboxView();
  const inbox = useInbox(tab);
  const createCase = useCreateCase();
  const updateItem = useUpdateInboxItem();
  const [title, setTitle] = useState("");
  const [selectedRaw, setSelected] = useState(0);
  const [undo, setUndo] = useState<InboxItem | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Två vyer – samma rader (3.A). rows = raderna i visningsordning, för J/K.
  const data = inbox.data ?? [];
  const tree = view === "project" ? inboxProjectTree(data) : [];
  const rows = view === "project" ? flattenInboxTree(tree) : inboxList(data);
  const selected = Math.min(selectedRaw, Math.max(rows.length - 1, 0));
  const selectedId = rows[selected]?.case_id;
  const select = (row: InboxItem) => setSelected(rows.indexOf(row));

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

  function switchTab(t: InboxTab) {
    setTab(t);
    setSelected(0);
    setUndo(null);
  }

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  // Kortkommandon (3.A): J/K flytta, Enter öppna, E klar/tillbaka, Z ångra, C nytt ärende, V byt vy.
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
        case "v": writeView(view === "list" ? "project" : "list"); setSelected(0); break;
        case "c":
          e.preventDefault();
          if (tab !== "inbox") switchTab("inbox");
          setTimeout(() => inputRef.current?.focus(), 0);
          break;
        default: return;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const rowProps = (row: InboxItem) => ({
    row,
    selected: row.case_id === selectedId,
    onSelect: () => select(row),
    onToggleDone: () => toggleDone(row),
  });

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <nav className="flex gap-1 text-sm">
            <Pill active={tab === "inbox"} onClick={() => switchTab("inbox")}>Inkorg</Pill>
            <Pill active={tab === "done"} onClick={() => switchTab("done")}>Klara</Pill>
          </nav>
          <div className="flex gap-1 rounded-lg bg-zinc-200 p-0.5 text-xs" role="group" aria-label="Vy">
            <Seg active={view === "list"} onClick={() => { writeView("list"); setSelected(0); }}>Lista</Seg>
            <Seg active={view === "project"} onClick={() => { writeView("project"); setSelected(0); }}>Projekt</Seg>
          </div>
        </div>

        {tab === "inbox" && (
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
        {tab === "done" && (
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
            {tab === "inbox"
              ? "Inkorgen är tom. Skriv en rubrik ovan för att skapa ett ärende."
              : "Inget här än. Tryck E på en rad i inkorgen för att markera den som klar."}
          </p>
        )}

        {/* Listvyn: platt, senaste aktivitet först, sökvägen som etikett. */}
        {view === "list" && rows.length > 0 && (
          <ul className="divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white">
            {rows.map((row) => (
              <InboxRow key={row.case_id} {...rowProps(row)} label={(row.path_titles ?? []).join(" › ")} level={0} />
            ))}
          </ul>
        )}

        {/* Projektvyn: ett träd per huvudärende, ett indrag per nivå. */}
        {view === "project" && tree.length > 0 && (
          <div className="space-y-3">
            {tree.map((root) => (
              <ul key={root.id} className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">
                <TreeRows node={root} level={0} rowProps={rowProps} />
              </ul>
            ))}
          </div>
        )}

        <p className="mt-4 text-xs text-zinc-400">
          Kortkommandon (klicka utanför textrutan först): <kbd>J</kbd>/<kbd>K</kbd> flytta · <kbd>Enter</kbd> öppna ·{" "}
          <kbd>E</kbd> {tab === "inbox" ? "klar" : "tillbaka till inkorgen"} · <kbd>Z</kbd> ångra · <kbd>V</kbd> byt vy ·{" "}
          <kbd>C</kbd> nytt ärende
        </p>
      </main>

      {undo && (
        <div className="fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-4 rounded-lg bg-zinc-900 px-4 py-3 text-sm text-white shadow-lg">
          <span>”{undo.case_title}” markerat som klart</span>
          <button onClick={undoDone} className="font-semibold text-blue-300 hover:text-blue-200">Ångra</button>
        </div>
      )}
    </>
  );
}

type RowProps = { row: InboxItem; selected: boolean; onSelect: () => void; onToggleDone: () => void };

function TreeRows({ node, level, rowProps }: { node: InboxNode; level: number; rowProps: (r: InboxItem) => RowProps }) {
  return (
    <>
      {node.row ? (
        <InboxRow {...rowProps(node.row)} level={level} label="" />
      ) : (
        // Mellanrubrik: jag är inte själv med på den här nivån – rubrik utan länk (som i sökvägen, 3.B).
        <li
          className="py-2 pr-4 text-sm text-zinc-400"
          style={{ paddingLeft: 16 + level * 24 }}
          title="Du är inte själv med i det här ärendet"
        >
          {node.title ?? "(ärende i annan region)"}
        </li>
      )}
      {node.children.map((c) => <TreeRows key={c.id} node={c} level={level + 1} rowProps={rowProps} />)}
    </>
  );
}

function InboxRow({ row, selected, onSelect, onToggleDone, label, level }: RowProps & { label: string; level: number }) {
  const isDone = row.inbox_state === "done";
  return (
    <li className={`group flex items-center ${selected ? "bg-zinc-100" : ""}`} onMouseEnter={onSelect}>
      <Link
        href={`/cases/${row.case_id}`}
        className={`flex min-w-0 flex-1 items-center gap-3 py-3 pr-4 ${level > 0 ? "text-sm" : ""}`}
        style={{ paddingLeft: 16 + level * 24 }}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${row.is_unread ? "bg-blue-600" : "bg-transparent"}`} />
        <span className="min-w-0 flex-1 truncate">
          {label && <span className="mr-2 text-xs text-zinc-500">{label} ›</span>}
          <span className={row.is_unread ? "font-semibold" : ""}>{row.case_title ?? "(ärende i annan region)"}</span>
          {row.last_message_preview && (
            <span className="ml-2 text-sm text-zinc-400">– {row.last_message_preview}</span>
          )}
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

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 ${active ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-200"}`}
    >
      {children}
    </button>
  );
}

function Seg({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-md px-3 py-1 ${active ? "bg-white shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}
    >
      {children}
    </button>
  );
}

function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "nyss";
  if (diff < 3600) return `${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h`;
  return new Date(iso).toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
}
