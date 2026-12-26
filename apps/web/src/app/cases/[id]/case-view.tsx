"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { compareDue, normalizeCaseTitle } from "@orbicase/shared";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  useBreadcrumb, useCase, useCreateSubcase, useMe, useSubcaseAssignees, useSubcases, useUpdateInboxItem,
} from "@/lib/queries";
import { useLiveCase } from "@/lib/live";
import { Card, DueDate, PAGE, StatusBadge } from "@/components/ui";
import { ProjectFieldsCard } from "@/components/project-fields";
import { Attributes } from "./attributes";
import { Description } from "./description";
import { Files } from "./files";
import { People, Thread } from "./thread";

export function CaseView() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const query = useCase(id);
  const c = query.data;
  const markRead = useUpdateInboxItem().mutate;
  // Opened from team planning: a clear way back to the view as I left it (decision 2026-12-26).
  const from = useSearchParams().get("from");
  const back = from?.startsWith("/planning/team") ? from : null;

  // Opening the case marks my inbox row as read.
  useEffect(() => {
    if (c) markRead({ case_id: c.id, is_unread: false });
  }, [c, markRead]);

  // Live: others' changes show up by themselves; something new in the thread while I look at it is read.
  useLiveCase(id, () => markRead({ case_id: id, is_unread: false }));

  return (
    <main className={`${PAGE} py-6`}>
      {back && (
        <Link href={back} className="mb-3 inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700">
          ← {t("planning.backToTeam")}
        </Link>
      )}
      <Breadcrumb id={id} />

      {query.isPending && <p className="mt-6 text-sm text-zinc-500">{t("common.loading")}</p>}
      {query.isError && <p className="mt-6 text-sm text-red-600">{t("case.loadFailed", { detail: errorText(query.error) })}</p>}
      {query.isSuccess && !c && (
        <p className="mt-6 text-sm text-zinc-500">{t("case.notFound")}</p>
      )}

      {c && (
        // Left ~70 %: title, description, subcases, thread. Right ~30 %: details, people, files (3.B, 2026-12-21).
        <div className="mt-3 grid gap-4 lg:grid-cols-[7fr_3fr]">
          <div className="min-w-0 space-y-4">
            <Card>
              <div className="flex items-start justify-between gap-4">
                <h1 className="text-2xl font-semibold">{c.title}</h1>
                <StatusBadge status={c.status} kind={c.kind} />
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                {c.kind === "project" ? `${t("common.project")} · ` : ""}
                {t("case.created", { date: format.dateTimeLong(c.created_at) })}
              </p>
            </Card>
            <Description key={c.id} caseId={c.id} initial={c.description_json} />
            {c.depth < 5 ? (
              <Subcases parentId={c.id} parentAncestors={c.ancestor_ids} />
            ) : (
              <Card><p className="text-sm text-zinc-500">{t("case.maxDepth")}</p></Card>
            )}
            <Thread caseId={c.id} kind={c.kind} orgId={c.owner_org_id} />
          </div>

          <aside className="space-y-4">
            <Card title={t("case.details")}>
              <Attributes c={c} />
            </Card>
            {c.kind === "project" && <ProjectFieldsCard projectId={c.id} />}
            <People caseId={c.id} />
            <Files caseId={c.id} />
          </aside>
        </div>
      )}
    </main>
  );
}

function Breadcrumb({ id }: { id: string }) {
  const { t } = useTranslation();
  const crumbs = useBreadcrumb(id).data ?? [];
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm text-zinc-500">
      <Link href="/inbox" className="hover:text-zinc-900">{t("inbox.tabInbox")}</Link>
      {crumbs.map((b) => (
        <span key={b.id} className="flex items-center gap-1">
          <span>›</span>
          {b.has_access ? (
            <Link href={`/cases/${b.id}`} className="hover:text-zinc-900">{b.title}</Link>
          ) : (
            <span title={t("case.noAccess")}>{b.title}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

type Sub = NonNullable<ReturnType<typeof useSubcases>["data"]>[number];

const isDone = (status: string) => status === "resolved" || status === "closed";

// Open first by nearest deadline (none last), finished last – the same order as the inbox.
function bySchedule(a: Sub, b: Sub) {
  if (isDone(a.status) !== isDone(b.status)) return isDone(a.status) ? 1 : -1;
  // Same deadline → oldest first (compareDue puts the later "activity" first, so the dates are swapped).
  return compareDue(a.due_date, b.created_at, b.due_date, a.created_at);
}

const GRID = "grid grid-cols-[1.25rem_minmax(0,1fr)_7rem_4.5rem_4rem_6.5rem] items-center gap-x-3";

/**
 * Subcases (decision 2026-12-21): a flat table of the direct subcases with deadline and time left.
 * A subcase with subcases of its own can be expanded; everything below it is then listed flat
 * (one indent, the path as a label), not as a deeper tree. All levels I have access to, whatever my role.
 */
function Subcases({ parentId, parentAncestors }: { parentId: string; parentAncestors: string[] }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const subs = useSubcases(parentId);
  const create = useCreateSubcase(parentId, parentId, parentAncestors);
  const [title, setTitle] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const rows = subs.data ?? [];
  const assignees = useSubcaseAssignees(parentId).data;
  const me = useMe().data;
  const who = (r: Sub) => {
    if (!r.assignee_id) return "";
    if (r.assignee_id === me) return t("common.you");
    const a = assignees?.get(r.id);
    if (!a) return "";
    return a.is_erased ? t("common.deletedUser") : (a.display_name ?? t("common.unknown"));
  };
  const titleOf = new Map(rows.map((r) => [r.id, r.title]));
  const direct = rows.filter((r) => r.parent_case_id === parentId).sort(bySchedule);
  const below = (id: string) => rows.filter((r) => r.ancestor_ids.includes(id));
  const done = rows.filter((r) => isDone(r.status)).length;

  function toggle(id: string) {
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const t = normalizeCaseTitle(title);
    if (!t) return;
    create.mutate({ id: crypto.randomUUID(), title: t });
    setTitle("");
  }

  return (
    <Card title={t("case.subcases")} meta={rows.length > 0 ? t("case.subcasesDone", { done, total: rows.length }) : null}>
      {direct.length > 0 && (
        <div className="-mx-4 -mt-4 mb-3 border-b border-zinc-200 text-sm">
          <div className={`${GRID} border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium text-zinc-500`}>
            <span />
            <span>{t("case.colCase")}</span>
            <span>{t("case.assignee")}</span>
            <span className="text-right">{t("case.dueDate")}</span>
            <span className="text-right">{t("case.remainingShort")}</span>
            <span className="text-right">{t("case.status")}</span>
          </div>
          <ul className="divide-y divide-zinc-100">
            {direct.map((r) => {
              const sub = below(r.id);
              const isOpen = open.has(r.id);
              return (
                <li key={r.id}>
                  <SubRow r={r} who={who(r)} count={sub.length} doneCount={sub.filter((x) => isDone(x.status)).length} isOpen={isOpen} onToggle={() => toggle(r.id)} />
                  {isOpen && sub.length > 0 && (
                    <ul className="divide-y divide-zinc-100 border-t border-zinc-100 bg-zinc-50">
                      {[...sub].sort(bySchedule).map((x) => {
                        // The levels between the expanded subcase and this one, as a label.
                        const between = x.ancestor_ids.slice(x.ancestor_ids.indexOf(r.id) + 1).map((id) => titleOf.get(id)).filter(Boolean);
                        return <li key={x.id}><SubRow r={x} who={who(x)} label={between.join(" › ")} nested /></li>;
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <form onSubmit={onSubmit}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("case.newSubcase")}
          maxLength={500}
          className="w-full rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm outline-none focus:border-solid focus:border-zinc-900"
        />
      </form>
      {subs.isError && <p className="mt-1 text-sm text-red-600">{errorText(subs.error)}</p>}
      {create.isError && <p className="mt-1 text-sm text-red-600">{t("case.createFailed", { detail: errorText(create.error) })}</p>}
    </Card>
  );
}

function SubRow({ r, who, count = 0, doneCount = 0, isOpen = false, onToggle, label, nested = false }: {
  r: Sub; who: string; count?: number; doneCount?: number; isOpen?: boolean; onToggle?: () => void; label?: string; nested?: boolean;
}) {
  const { t } = useTranslation();
  const finished = isDone(r.status);
  const format = useFormat();
  const hours = r.remaining_minutes ? format.hours(r.remaining_minutes) : "";
  return (
    <div className={`${GRID} px-3 py-2 hover:bg-zinc-100 ${finished ? "text-zinc-400" : ""}`}>
      {count > 0 ? (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          title={isOpen ? t("case.collapse") : t("case.expand")}
          className="h-5 w-5 rounded text-xs text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900"
        >
          {isOpen ? "▾" : "▸"}
        </button>
      ) : <span />}
      <Link href={`/cases/${r.id}`} className={`flex min-w-0 items-center gap-2 ${nested ? "pl-4" : ""}`}>
        <span className="min-w-0 truncate">
          {label && <span className="mr-1 text-xs text-zinc-500">{label} ›</span>}
          <span className={`hover:underline ${finished ? "line-through" : ""}`}>{r.title}</span>
        </span>
        {count > 0 && <span className="shrink-0 text-xs text-zinc-400">{doneCount}/{count}</span>}
        {r.kind === "project" && <span className="shrink-0 text-xs text-zinc-500">{t("common.project")}</span>}
      </Link>
      <span className="truncate text-xs text-zinc-600" title={who}>{who}</span>
      <DueDate date={finished ? null : r.due_date} className="text-right text-xs" />
      <span className="text-right text-xs text-zinc-600">{!finished && hours ? t("case.hoursValue", { hours }) : ""}</span>
      <span className="text-right"><StatusBadge status={r.status} kind={r.kind} /></span>
    </div>
  );
}
