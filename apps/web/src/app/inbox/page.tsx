"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  flattenInboxTree, hoursToMinutes, inboxList, minutesToHours, inboxProjectTree, normalizeCaseTitle,
  type InboxItem, type InboxNode, type InboxSort, type InboxView,
} from "@orbicase/shared";
import { OrgInvitations } from "@/components/org-invitations";
import { DateField } from "@/components/date-field";
import { AppHeader } from "@/components/app-header";
import { RemainingHours, Summary } from "@/components/planning/load";
import { DueDate, PAGE, StatusBadge } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { missingOf, useMyPlanningOn, usePlan } from "@/lib/planning";
import {
  useCreateCase, useInbox, useMe, useMyCaseOrgs, useNewCaseDefaults, useUpdateInboxItem, type InboxScope, type InboxTab,
} from "@/lib/queries";

const UNDO_MS = 6000;

// The chosen view and sort order are kept in the browser so they stay until next time.
const listeners = new Set<() => void>();
function storedChoice<T extends string>(key: string, values: readonly T[], fallback: T) {
  const read = (): T => {
    const v = localStorage.getItem(key);
    return values.includes(v as T) ? (v as T) : fallback;
  };
  return {
    write(v: T) {
      localStorage.setItem(key, v);
      listeners.forEach((l) => l());
    },
    use: () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read, () => fallback),
  };
}
const viewChoice = storedChoice<InboxView>("orbicase.inboxView", ["list", "project"], "list");
const sortChoice = storedChoice<InboxSort>("orbicase.inboxSort", ["due", "activity"], "due");
const scopeChoice = storedChoice<InboxScope>("orbicase.inboxScope", ["mine", "all"], "mine");
const writeView = viewChoice.write;

// The organizations to show (none chosen = all), kept like the choices above.
const ORGS_KEY = "orbicase.inboxOrgs";
function useOrgFilter(): [string[], (ids: string[]) => void] {
  const raw = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); },
    () => localStorage.getItem(ORGS_KEY) ?? "[]", () => "[]");
  const ids = useMemo(() => {
    try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; }
    catch { return []; }
  }, [raw]);
  const write = (next: string[]) => { localStorage.setItem(ORGS_KEY, JSON.stringify(next)); listeners.forEach((l) => l()); };
  return [ids, write];
}

/** The organization of a tree: its first row of my own (subcases always follow the main case). */
function orgOfNode(n: InboxNode): string | null {
  if (n.row?.owner_org_id) return n.row.owner_org_id;
  for (const c of n.children) { const o = orgOfNode(c); if (o) return o; }
  return null;
}
function nameOfNode(n: InboxNode): string | null {
  if (n.row) return n.row.org_name ?? null;
  for (const c of n.children) { const o = nameOfNode(c); if (o) return o; }
  return null;
}

export default function InboxPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [tab, setTab] = useState<InboxTab>("inbox");
  const view = viewChoice.use();
  const sort = sortChoice.use();
  const scope = scopeChoice.use();
  const me = useMe().data;
  const inbox = useInbox(tab, sort, scope, me);
  // With planning: what does not fit before its deadline, and the lowest margin (3.H.3).
  // Planning is secondary: fetched once the cases are shown.
  const plan = usePlan(me, null, useMyPlanningOn(me) && inbox.isSuccess);
  const missing = useMemo(() => missingOf(plan.plans), [plan.plans]);
  const createCase = useCreateCase();
  const caseOrgsData = useMyCaseOrgs(me).data;
  const caseOrgs = useMemo(() => caseOrgsData ?? [], [caseOrgsData]);
  const [pickedOrg, setPickedOrg] = useState<string | null>(null);
  const newCaseOrg = caseOrgs.find((o) => o.id === pickedOrg) ?? caseOrgs.find((o) => o.is_default) ?? null;
  const updateItem = useUpdateInboxItem();
  const [title, setTitle] = useState("");
  // Deadline and time left for the new case: the defaults (0047) until the person changes them.
  const defaults = useNewCaseDefaults().data;
  const [dueRaw, setDue] = useState<string | null>(null);
  const [hoursRaw, setHours] = useState<string | null>(null);
  const due = dueRaw ?? defaults?.due_date ?? "";
  const hours = hoursRaw ?? minutesToHours(defaults?.remaining_minutes ?? null);
  const minutes = hoursToMinutes(hours);
  const [selectedRaw, setSelected] = useState(0);
  const [undo, setUndo] = useState<InboxItem | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Two views – same rows (3.A). rows = the rows in display order, for J/K.
  const data = inbox.rows;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = inbox;
  const loadMore = () => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); };

  // The project view groups by project, so it needs every row: fetch page after page.
  useEffect(() => {
    if (view === "project" && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [view, hasNextPage, isFetchingNextPage, fetchNextPage]);
  // Organizations to filter on: mine, and any a loaded row belongs to. Private = my personal workspace.
  const [orgFilter, setOrgFilter] = useOrgFilter();
  const orgName = (id: string | null, name: string | null) =>
    caseOrgs.find((o) => o.id === id)?.org_type === "personal" ? t("caseOrg.private") : (name ?? "");
  const orgOptions = useMemo(() => {
    const out = new Map<string, string | null>();
    for (const o of caseOrgs) out.set(o.id, o.name);
    for (const r of data) if (r.owner_org_id && !out.has(r.owner_org_id)) out.set(r.owner_org_id, r.org_name ?? null);
    return [...out.entries()].map(([id, name]) => ({ id, name }));
  }, [caseOrgs, data]);
  const activeFilter = orgFilter.filter((id) => orgOptions.some((o) => o.id === id));
  const shown = (org: string | null) => activeFilter.length === 0 || (org !== null && activeFilter.includes(org));
  const tree = view === "project" ? inboxProjectTree(data, sort).filter((n) => shown(orgOfNode(n))) : [];
  const rows = view === "project" ? flattenInboxTree(tree) : inboxList(data, sort).filter((r) => shown(r.owner_org_id ?? null));
  const heads = (
    <ColumnHeads sort={sort} onSort={(v) => { sortChoice.write(v); setSelected(0); }}
      orgs={orgOptions.map((o) => ({ id: o.id, label: orgName(o.id, o.name) }))} chosen={activeFilter}
      onChoose={(ids) => { setOrgFilter(ids); setSelected(0); }} />
  );
  const selected = Math.min(selectedRaw, Math.max(rows.length - 1, 0));
  const selectedId = rows[selected]?.case_id;
  const select = (row: InboxItem) => setSelected(rows.indexOf(row));

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const t = normalizeCaseTitle(title);
    if (!t || minutes === undefined) return;
    createCase.mutate({
      id: crypto.randomUUID(), title: t, org: newCaseOrg && { id: newCaseOrg.id, name: newCaseOrg.org_type === "personal" ? null : newCaseOrg.name },
      due: due || null, minutes, assignee: me ?? null,
    });
    setTitle("");
    setDue(null);
    setHours(null);
    inputRef.current?.focus();
    setSelected(0);
  }

  // A date field does not always submit its form on Enter: do it here, the same for all fields.
  function submitOnEnter(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }

  /** E in the inbox: done (with Undo). E under Done: back to the inbox. */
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

  // Shortcuts (3.A): J/K move, Enter open, E done/back, Z undo, C new case, V switch view.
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
        case "j":
          setSelected(Math.min(selected + 1, rows.length - 1));
          if (selected >= rows.length - 10) loadMore();
          break;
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
    missing: missing.get(row.case_id) ?? 0,
    // My private workspace says "Private"; any other organization its name.
    orgLabel: orgName(row.owner_org_id ?? null, row.org_name ?? null),
  });
  const nodeOrgLabel = (n: InboxNode) => { const id = orgOfNode(n); return id ? orgName(id, nameOfNode(n)) : ""; };

  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <OrgInvitations className="mb-4" />
        <div className="mb-4 flex items-center justify-between gap-4">
          <nav className="flex gap-1 text-sm">
            <Pill active={tab === "inbox"} onClick={() => switchTab("inbox")}>{t("inbox.tabInbox")}</Pill>
            <Pill active={tab === "done"} onClick={() => switchTab("done")}>{t("inbox.tabDone")}</Pill>
          </nav>
          <div className="flex items-center gap-4">
          <label className="flex items-center gap-1.5 text-sm text-zinc-700" title={t("inbox.showAllHint")}>
            <input type="checkbox" checked={scope === "all"} onChange={(e) => { scopeChoice.write(e.target.checked ? "all" : "mine"); setSelected(0); }} />
            {t("inbox.showAll")}
          </label>
          <div className="flex gap-1 rounded-lg bg-zinc-300 p-0.5 text-xs" role="group" aria-label={t("inbox.view")}>
            <Seg active={view === "list"} onClick={() => { writeView("list"); setSelected(0); }}>{t("inbox.viewList")}</Seg>
            <Seg active={view === "project"} onClick={() => { writeView("project"); setSelected(0); }}>{t("inbox.viewProject")}</Seg>
          </div>
          </div>
        </div>

        {tab === "inbox" && plan.plans && (
          <p className="mb-3 flex flex-wrap items-baseline gap-x-2 text-sm text-zinc-600" title={t("planning.spareHelp")}>
            <span>{t("inbox.myTime")}</span>
            <Summary plans={[...plan.plans.values()]} today={plan.today} showFree={false} />
            <Link href="/planning" className="text-xs text-zinc-500 hover:text-zinc-900 hover:underline">{t("inbox.toPlanning")}</Link>
          </p>
        )}
        {tab === "inbox" && (
          <form onSubmit={onCreate} className="mb-4 flex gap-2">
            <input
              ref={inputRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("inbox.newCase")}
              maxLength={500}
              className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 outline-none focus:border-zinc-900"
            />
            {/* Enter in any of the fields creates the case; Tab moves to the next one. */}
            {/* One tab stop, and a calendar with week numbers (not the browser's date input). */}
            <DateField value={due} onChange={setDue} onKeyDown={submitOnEnter} label={t("inbox.newDeadline")}
              className="w-32 rounded-lg border border-zinc-300 bg-white px-2 py-2 text-sm tabular-nums outline-none focus:border-zinc-900" />
            <label className={`flex w-20 items-center rounded-lg border bg-white pr-2 text-sm focus-within:border-zinc-900 ${minutes === undefined ? "border-red-400" : "border-zinc-300"}`}
              title={t("inbox.newRemaining")}>
              <input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} onKeyDown={submitOnEnter}
                aria-label={t("inbox.newRemaining")} aria-invalid={minutes === undefined}
                className="w-full min-w-0 rounded-lg bg-transparent px-2 py-2 text-right outline-none" />
              <span className="text-zinc-500">{t("inbox.hoursUnit")}</span>
            </label>
            {caseOrgs.length > 1 && newCaseOrg && (
              <select value={newCaseOrg.id} onChange={(e) => setPickedOrg(e.target.value)} aria-label={t("caseOrg.label")}
                title={t("caseOrg.label")} className="max-w-48 rounded-lg border border-zinc-300 bg-white px-2 py-2 text-sm">
                {caseOrgs.map((o) => <option key={o.id} value={o.id}>{o.org_type === "personal" ? t("caseOrg.private") : o.name}</option>)}
              </select>
            )}
          </form>
        )}
        {tab === "done" && (
          <p className="mb-4 text-sm text-zinc-500">{t("inbox.doneIntro")}</p>
        )}
        {createCase.isError && (
          <p className="mb-4 text-sm text-red-600">{t("inbox.createFailed", { detail: errorText(createCase.error) })}</p>
        )}

        {inbox.isPending && <p className="text-sm text-zinc-500">{t("common.loading")}</p>}
        {inbox.isError && <p className="text-sm text-red-600">{t("inbox.loadFailed", { detail: errorText(inbox.error) })}</p>}
        {inbox.isSuccess && rows.length === 0 && (activeFilter.length > 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500">
            {t("inbox.emptyOrgFilter")}{" "}
            <button type="button" onClick={() => setOrgFilter([])} className="text-zinc-700 underline hover:text-zinc-900">{t("inbox.clearOrgFilter")}</button>
          </p>
        ) : (
          <p className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500">
            {tab === "done" ? t("inbox.emptyDone") : scope === "mine" ? t("inbox.emptyMine") : t("inbox.emptyInbox")}
          </p>
        ))}

        {/* The list view: flat, nearest deadline first (none last) or latest activity first, the path as a label. */}
        {view === "list" && rows.length > 0 && (
          <ul className="divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-sm">
            {heads}
            {rows.map((row) => (
              <InboxRow key={row.case_id} {...rowProps(row)} label={(row.path_titles ?? []).join(" › ")} level={0} />
            ))}
            {hasNextPage && <MoreRows loading={isFetchingNextPage} onVisible={loadMore} />}
          </ul>
        )}

        {/* The project view: one tree per root case, one indent per level. */}
        {view === "project" && hasNextPage && (
          <p className="mb-2 text-xs text-zinc-500">{t("inbox.loadingAll", { count: rows.length })}</p>
        )}
        {view === "project" && tree.length > 0 && (
          <div className="space-y-3">
            {tree.map((root) => (
              <ul key={root.id} className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-sm">
                {root === tree[0] && heads}
                <TreeRows node={root} level={0} rowProps={rowProps} rootOrg={nodeOrgLabel(root)} />
              </ul>
            ))}
          </div>
        )}

        <p className="mt-4 text-xs text-zinc-400">
          {t("inbox.shortcuts.label")} <kbd>J</kbd>/<kbd>K</kbd> {t("inbox.shortcuts.move")} · <kbd>Enter</kbd>{" "}
          {t("inbox.shortcuts.open")} · <kbd>E</kbd> {tab === "inbox" ? t("inbox.shortcuts.done") : t("inbox.shortcuts.back")} ·{" "}
          <kbd>Z</kbd> {t("inbox.shortcuts.undo")} · <kbd>V</kbd> {t("inbox.shortcuts.switchView")} · <kbd>C</kbd>{" "}
          {t("inbox.shortcuts.newCase")}
        </p>
      </main>

      {undo && (
        <div className="fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-4 rounded-lg bg-zinc-900 px-4 py-3 text-sm text-white shadow-lg">
          <span>{t("inbox.undoToast", { title: undo.case_title ?? "" })}</span>
          <button onClick={undoDone} className="font-semibold text-blue-300 hover:text-blue-200">{t("inbox.undo")}</button>
        </div>
      )}
    </>
  );
}

type RowProps = { row: InboxItem; selected: boolean; onSelect: () => void; onToggleDone: () => void; missing: number; orgLabel: string };

/** In the project view only the main case (level 0) says which organization the tree belongs to. */
function TreeRows({ node, level, rowProps, rootOrg = "" }: { node: InboxNode; level: number; rowProps: (r: InboxItem) => RowProps; rootOrg?: string }) {
  const { t } = useTranslation();
  return (
    <>
      {node.row ? (
        <InboxRow {...rowProps(node.row)} orgLabel={rootOrg} level={level} label="" isHeading={node.children.length > 0} />
      ) : (
        // Intermediate heading: I am not part of this level – title without a link (like the breadcrumb, 3.B).
        <li
          className={`${HEADING_ROW} flex cursor-default items-center gap-3 py-1.5 text-zinc-400 ${level > 0 ? "text-sm" : ""}`}
          style={{ paddingLeft: 16 + level * 24 }}
          title={t("inbox.notMember")}
        >
          <span className="min-w-0 flex-1 truncate">{node.title ?? t("common.otherRegionCase")}</span>
          {/* Same place as the organization column on the rows: the columns to its right stay empty. */}
          <span className="w-28 shrink-0 truncate text-right text-xs font-normal text-zinc-500">{rootOrg}</span>
          <span className="w-[464px] shrink-0" />
        </li>
      )}
      {node.children.map((c) => <TreeRows key={c.id} node={c} level={level + 1} rowProps={rowProps} />)}
    </>
  );
}

// A case with subcases in the tree (at any level) is a main case ("huvudärende") and gets a
// grey heading row; a single case without subcases is an ordinary row. The active row: faint blue with a blue edge
// on the left, so the selection shows without relying on colour alone (decision 2026-12-21).
const HEADING_ROW = "bg-zinc-100 font-semibold";
const SELECTED_ROW = "bg-blue-50 shadow-[inset_3px_0_0_var(--color-blue-500)]";

function InboxRow({ row, selected, onSelect, onToggleDone, missing, orgLabel, label, level, isHeading = false }: RowProps & { label: string; level: number; isHeading?: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const isDone = row.inbox_state === "done";
  return (
    <li className={`group flex items-center ${isHeading ? "font-semibold" : ""} ${selected ? SELECTED_ROW : isHeading ? HEADING_ROW : ""}`} onMouseEnter={onSelect}>
      <Link
        href={`/cases/${row.case_id}`}
        className={`flex min-w-0 flex-1 items-center gap-3 py-1.5 pr-4 ${level > 0 ? "text-sm" : ""}`}
        style={{ paddingLeft: 16 + level * 24 }}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${row.is_unread ? "bg-blue-600" : "bg-transparent"}`} />
        <span className="min-w-0 flex-1 truncate">
          {label && <span className="mr-2 text-xs text-zinc-500">{label} ›</span>}
          {/* Someone mentioned me in the thread (0068): shown under "my cases" too, until I mark it done. */}
          {row.mentioned && <span className="mr-1.5 rounded bg-blue-100 px-1 text-xs font-semibold text-blue-800" title={t("inbox.mentioned")}>@</span>}
          <span className={row.is_unread ? "font-semibold" : ""}>{row.case_title ?? t("common.otherRegionCase")}</span>
          {row.last_message_preview && (
            <span className="ml-2 text-sm text-zinc-400">– {row.last_message_preview}</span>
          )}
        </span>
        {/* Which organization the case belongs to (in the project view: on the main case only). */}
        <span className="w-28 shrink-0 truncate text-right text-xs font-normal text-zinc-500" title={orgLabel}>{orgLabel}</span>
        <span className="flex w-24 shrink-0 justify-end"><StatusBadge status={row.case_status} /></span>
        <DueDate date={row.due_date} className="w-20 shrink-0 text-right text-xs" />
        <span className="w-20 shrink-0 text-right">
          {row.my_remaining_minutes > 0
            ? <RemainingHours minutes={row.my_remaining_minutes} missing={missing} />
            : ""}
        </span>
        <span className="w-16 shrink-0 text-right text-xs text-zinc-400">{format.relative(row.last_activity_at)}</span>
      </Link>
      <button
        onClick={onToggleDone}
        title={isDone ? t("inbox.backToInbox") : t("inbox.markDone")}
        className="mr-3 w-20 shrink-0 rounded-md px-2 py-0.5 text-xs text-zinc-500 opacity-0 hover:bg-zinc-200 hover:text-zinc-900 group-hover:opacity-100 focus:opacity-100"
      >
        {isDone ? t("inbox.backButton") : t("inbox.doneButton")}
      </button>
    </li>
  );
}

/** The last row of the list: fetches the next page when it scrolls into view (or on click). */
function MoreRows({ loading, onVisible }: { loading: boolean; onVisible: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLLIElement>(null);
  const cb = useRef(onVisible);
  useEffect(() => { cb.current = onVisible; });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => { if (entries[0]?.isIntersecting) cb.current(); }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <li ref={ref} className="py-3 text-center text-xs text-zinc-500">
      {loading ? t("common.loading") : <button onClick={onVisible} className="hover:text-zinc-900">{t("inbox.showMore")}</button>}
    </li>
  );
}

// Columns on the right: deadline | my time left | latest activity | (done button). Fixed widths so they line up.
function ColumnHeads({ sort, onSort, orgs, chosen, onChoose }: {
  sort: InboxSort; onSort: (s: InboxSort) => void;
  orgs: { id: string; label: string }[]; chosen: string[]; onChoose: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const head = (key: InboxSort, label: string, width: string) => (
    <button
      type="button"
      onClick={() => onSort(key)}
      aria-pressed={sort === key}
      title={t("inbox.sortBy", { column: label })}
      className={`${width} shrink-0 text-right hover:text-zinc-900 ${sort === key ? "font-semibold text-zinc-900" : ""}`}
    >
      {label}{sort === key ? " ↓" : ""}
    </button>
  );
  return (
    <li className="flex items-center bg-zinc-50 py-1 text-xs font-medium text-zinc-500">
      <span className="flex flex-1 items-center justify-end gap-3 pr-4">
        <OrgFilter orgs={orgs} chosen={chosen} onChoose={onChoose} />
        <span className="w-24 shrink-0" />
        {head("due", t("inbox.deadline"), "w-20")}
        <span className="w-20 shrink-0 text-right">{t("case.remainingShort")}</span>
        {head("activity", t("inbox.lastActivity"), "w-16")}
      </span>
      <span className="mr-3 w-20 shrink-0" />
    </li>
  );
}

/** The organization column's heading: a list to show one or more organizations (none ticked = all). */
function OrgFilter({ orgs, chosen, onChoose }: { orgs: { id: string; label: string }[]; chosen: string[]; onChoose: (ids: string[]) => void }) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  useEffect(() => {
    if (!at) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setAt(null);
    };
    const shut = () => setAt(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", shut, true);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); window.removeEventListener("scroll", shut, true); };
  }, [at]);
  const toggle = (id: string) => onChoose(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  return (
    <>
      <button ref={button} type="button" title={t("inbox.orgFilterHint")} aria-expanded={Boolean(at)}
        onClick={() => {
          const r = button.current?.getBoundingClientRect();
          setAt(at || !r ? null : { top: r.bottom + 4, right: window.innerWidth - r.right });
        }}
        className={`w-28 shrink-0 truncate text-right hover:text-zinc-900 ${chosen.length > 0 ? "font-semibold text-zinc-900" : ""}`}>
        {t("inbox.orgColumn")}{chosen.length > 0 ? ` (${chosen.length})` : ""} ▾
      </button>
      {at && createPortal(
        <div ref={panel} style={{ position: "fixed", top: at.top, right: at.right }}
          className="z-50 max-h-80 w-60 overflow-auto rounded-lg border border-zinc-300 bg-white p-1 text-sm shadow-lg">
          <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-zinc-100">
            <input type="checkbox" checked={chosen.length === 0} onChange={() => onChoose([])} />
            {t("inbox.orgAll")}
          </label>
          <div className="my-1 border-t border-zinc-100" />
          {orgs.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-zinc-100">
              <input type="checkbox" checked={chosen.includes(o.id)} onChange={() => toggle(o.id)} />
              <span className="truncate">{o.label}</span>
            </label>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 ${active ? "bg-zinc-900 text-white" : "text-zinc-700 hover:bg-zinc-300"}`}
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
