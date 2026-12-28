"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  addDays, FREE_POOL, hoursByWeek, isoWeek, lowestMargin, planByPool, planningRange, todayIso, weeklyMargins, weekStarts,
  type MarginRow, type PoolPlan,
} from "@orbicase/shared";
import { Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { usePlanningPeople, useTeamLoad, useTeamTime, type PlanningOrg, type TeamLoadRow, type TeamTimeRow } from "@/lib/queries";

const WEEKS = 8;

type Person = {
  id: string;
  name: string;
  isOwn: boolean;
  load: TeamLoadRow[];
  weekly: number[];           // lowest margin per week, over the person's pools
  low: MarginRow | null;      // lowest margin ahead
  hours: ReturnType<typeof hoursByWeek>;
  /** The margin on each case's deadline day (from the person's plan): what red cells show. */
  marginOf: Map<string, number>;
  /** Time lent to customers (own members): taken in full, effective minutes per week. */
  lent: Lent[];
};
type Lent = { org: string; name: string; weeks: number[]; load: TeamLoadRow[] };  // load: the cases planned in it
type Project = {
  key: string; label: string; load: TeamLoadRow[]; hours: ReturnType<typeof hoursByWeek>; firstDue: string;
  lent?: string;  // "lent to <customer>": the customer's id
};

/** An engagement's effective minutes per week. */
function lentWeeks(rows: TeamTimeRow[], weeks: string[]): number[] {
  return weeks.map((start) => {
    const end = addDays(start, 6);
    return rows.reduce((sum, r) => (r.day >= start && r.day <= end ? sum + r.effective : sum), 0);
  });
}

/**
 * Team planning (3.H.5, decision 2026-12-26): people × weeks with each week's lowest margin, a
 * person unfolds into their projects' hours per week; projects × weeks with hours, a project
 * unfolds into its people. Hours count in their deadline's week. The admin sees project names and
 * hours, not the contents; work at other organizations shows as "at <organization>".
 * Seen from the own organization, time lent to a customer is taken in full (decision 2026-12-26):
 * an own member's margin counts only the time not lent, the customer's cases are left out, and the
 * engagement shows as "lent to <customer>" with its hours; it unfolds into the cases planned in it
 * with their titles (0041).
 * Projects unfold into their cases; a case opens with a way back here (decision 2026-12-26): the
 * tab and what is unfolded live in the address, and the scroll position is kept for the way back.
 */
export function TeamPlanning({ org }: { org: PlanningOrg }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const view = useViewState(org.id);
  const tab = view.tab;
  const today = todayIso();
  const weeks = useMemo(() => weekStarts(today, WEEKS), [today]);
  const load = useTeamLoad(org.id);
  const range = planningRange(today, load.data ?? [], WEEKS + 1); // +1: at the weekend the weeks start next Monday
  const time = useTeamTime(org.id, range.from, range.to, load.isSuccess);
  const names = usePlanningPeople(org.id);

  const projectKey = useCallback((l: TeamLoadRow) =>
    l.project_id && l.project_title ? `p:${l.project_id}` : l.owner_org_id !== org.id ? `o:${l.owner_org_id}` : "other", [org.id]);
  const projectLabel = useCallback((l: TeamLoadRow) =>
    l.project_id && l.project_title ? l.project_title
      : l.owner_org_id !== org.id ? t("planning.atOrg", { org: l.owner_org_name ?? "" }) : t("planning.otherCases"), [org.id, t]);

  const people = useMemo<Person[]>(() => {
    if (!load.data || !time.data) return [];
    const ids = new Set([...load.data.map((l) => l.user_id), ...time.data.map((r) => r.user_id)]);
    return [...ids].map((id) => {
      const isOwn = load.data.find((l) => l.user_id === id)?.is_own ?? names.data?.find((p) => p.user_id === id)?.is_own ?? true;
      const times = time.data.filter((r) => r.user_id === id);
      // Own members: only the time not lent and the work planned in it.
      const mine = load.data.filter((l) => l.user_id === id && (!isOwn || !l.pool_org));
      const pools = planByPool(isOwn ? times.filter((r) => !r.org_id) : times, mine, today);
      const plans = isOwn ? [pools.get(FREE_POOL)].filter((p): p is PoolPlan => Boolean(p)) : [...pools.values()];
      const lent: Lent[] = [];
      if (isOwn) {
        for (const o of new Set(times.filter((r) => r.org_id).map((r) => r.org_id!))) {
          const rows = times.filter((r) => r.org_id === o);
          lent.push({ org: o, name: rows[0]!.org_name ?? "", weeks: lentWeeks(rows, weeks),
                      load: load.data.filter((l) => l.user_id === id && l.pool_org === o) });
        }
      }
      const perPool = plans.map((p) => weeklyMargins(p, weeks));
      const weekly = weeks.map((_, i) => Math.min(...perPool.map((w) => w[i]!)));
      const low = lowest(plans);
      const name = names.data?.find((p) => p.user_id === id)?.display_name ?? "…";
      const marginOf = new Map<string, number>();
      for (const p of plans) for (const r of p.margins) for (const c of r.cases) marginOf.set(c, r.margin);
      return { id, name, isOwn, load: mine, weekly, low, hours: hoursByWeek(mine, weeks), lent, marginOf };
    }).sort((a, b) => (a.low?.margin ?? Infinity) - (b.low?.margin ?? Infinity) || a.name.localeCompare(b.name));
  }, [load.data, time.data, names.data, today, weeks]);

  const projects = useMemo<Project[]>(() => {
    const groups = new Map<string, TeamLoadRow[]>();
    for (const l of people.flatMap((p) => p.load)) groups.set(projectKey(l), [...(groups.get(projectKey(l)) ?? []), l]);
    const list: Project[] = [...groups].map(([key, rows]) => ({
      key, label: projectLabel(rows[0]!), load: rows, hours: hoursByWeek(rows, weeks),
      firstDue: rows.reduce((m, r) => (r.due_date && r.due_date < m ? r.due_date : m), "9999"),
    }));
    // Lent time as its own rows: the engagement's hours per week, its people when unfolded.
    const lent = new Map<string, { name: string; weeks: number[] }>();
    for (const l of people.flatMap((p) => p.lent)) {
      const cur = lent.get(l.org) ?? { name: l.name, weeks: weeks.map(() => 0) };
      cur.weeks = cur.weeks.map((m, i) => m + l.weeks[i]!);
      lent.set(l.org, cur);
    }
    for (const [o, l] of lent) {
      list.push({ key: `lent:${o}`, label: t("planning.lentTo", { org: l.name }), load: [], lent: o, firstDue: "9998",
                  hours: { weeks: l.weeks, later: 0, total: l.weeks.reduce((a, b) => a + b, 0) } });
    }
    return list.sort((a, b) => (a.key === "other" ? 1 : b.key === "other" ? -1 : a.firstDue.localeCompare(b.firstDue)));
  }, [people, weeks, projectKey, projectLabel, t]);

  const error = load.error ?? time.error ?? names.error;
  const ready = Boolean(load.data && time.data);
  useEffect(() => { if (ready) view.restoreScroll(); }, [ready, view]);

  return (
    <Card padding="none" title={t("planning.teamPlanning")} meta={org.name}
      actions={(
        <div className="flex items-center gap-3">
        <Link href={view.newProjectHref} className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-700">
          + {t("planning.newProject")}
        </Link>
        <div className="flex gap-1 rounded-lg bg-zinc-300 p-0.5 text-xs" role="group">
          <Seg active={tab === "people"} onClick={() => view.setTab("people")}>{t("planning.byPeople")}</Seg>
          <Seg active={tab === "projects"} onClick={() => view.setTab("projects")}>{t("planning.byProjects")}</Seg>
        </div>
        </div>
      )}>
      <p className="px-4 pt-3 text-sm text-zinc-500">{tab === "people" ? t("planning.byPeopleHelp") : t("planning.byProjectsHelp")}</p>
      {error && <p className="px-4 py-2 text-sm text-red-600">{errorText(error)}</p>}
      {!error && (!load.data || !time.data) && <p className="px-4 py-3 text-sm text-zinc-500">{t("common.loading")}</p>}
      {load.data && time.data && (
        <div className="overflow-x-auto px-2 py-3">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-zinc-500">
                <th className="px-2 text-left font-normal" />
                <th className="px-2 text-right font-normal">{t("planning.left")}</th>
                {weeks.map((w) => (
                  <th key={w} className="px-1 text-right font-normal">
                    <div className="font-medium text-zinc-700">{t("planning.weekHeading", { week: isoWeek(w) })}</div>
                    <div>{format.date(w)}</div>
                  </th>
                ))}
                <th className="px-2 text-right font-normal">{t("planning.later")}</th>
                <th className="px-2 text-right font-normal">{tab === "people" ? t("planning.lowest") : ""}</th>
              </tr>
            </thead>
            {tab === "people"
              ? <PeopleRows people={people} weeks={weeks} org={org} projectKey={projectKey} projectLabel={projectLabel} view={view} />
              : <ProjectRows projects={projects} people={people} weeks={weeks} view={view} />}
          </table>
          {people.length === 0 && <p className="px-2 py-2 text-sm text-zinc-500">{t("planning.noPeople")}</p>}
        </div>
      )}
    </Card>
  );
}

type View = ReturnType<typeof useViewState>;

/** The tab and the unfolded rows, kept in the address so that the way back from a case finds them. */
function useViewState(orgId: string) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const query = params.toString();
  return useMemo(() => {
    const open = new Set((params.get("open") ?? "").split(",").filter(Boolean));
    const here = (next: URLSearchParams) => { next.set("org", orgId); return `${pathname}?${next.toString()}`; };
    const go = (change: (p: URLSearchParams) => void) => {
      const next = new URLSearchParams(query);
      change(next);
      router.replace(here(next), { scroll: false });
    };
    const url = here(new URLSearchParams(query));
    return {
      tab: params.get("tab") === "projects" ? "projects" as const : "people" as const,
      setTab: (tab: "people" | "projects") => go((p) => { if (tab === "people") p.delete("tab"); else p.set("tab", tab); }),
      isOpen: (key: string) => open.has(key),
      toggle: (key: string) => go((p) => {
        const n = new Set(open);
        if (n.has(key)) n.delete(key); else n.add(key);
        if (n.size) p.set("open", [...n].join(",")); else p.delete("open");
      }),
      /** A case's address, with the way back here; remembers where on the page I was. */
      orgId,
      newProjectHref: `/planning/team/new?org=${orgId}&from=${encodeURIComponent(url)}`,
      caseHref: (id: string) => `/planning/team/case/${id}?org=${orgId}&from=${encodeURIComponent(url)}`,
      leave: () => sessionStorage.setItem(`scroll:${url}`, String(window.scrollY)),
      restoreScroll: () => {
        const y = sessionStorage.getItem(`scroll:${url}`);
        if (y === null) return;
        sessionStorage.removeItem(`scroll:${url}`);
        requestAnimationFrame(() => window.scrollTo(0, Number(y)));
      },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `params` changes with `query`
  }, [query, orgId, pathname, router]);
}

/** One case under an unfolded project: clickable when I may open it, hours in its deadline's week. */
/**
 * A person's hours in a week; red with what is short in parentheses when the person's time that
 * week does not suffice (decision 2026-12-26), like the inbox's "10 (−2)".
 */
export function WeekHours({ minutes, margin }: { minutes: number; margin?: number }) {
  const format = useFormat();
  if (!minutes) return <td className="px-1" />;
  const short = margin !== undefined && margin < 0;
  return (
    <td className="px-1 text-right tabular-nums">
      {short ? (
        <span className="whitespace-nowrap rounded bg-red-100 px-1 font-medium text-red-800">
          {format.hoursUp(minutes)} (−{format.hoursUp(-margin)})
        </span>
      ) : format.hoursUp(minutes)}
    </td>
  );
}

/** A row's week as hoursByWeek counts it: the deadline's week, a passed deadline this week; -1 = later or undated. */
function weekOf(due: string | null, weeks: string[]): number {
  if (!due || !weeks.length || due > addDays(weeks[weeks.length - 1]!, 6)) return -1;
  const i = weeks.findIndex((s) => due <= addDays(s, 6));
  return i < 0 ? 0 : i;
}

/**
 * The lowest margin on the deadline days of the cases in one week's cell (decision 2026-12-26):
 * red only when one of those deadlines does not fit, not because of another day of the week.
 */
export function cellMargins(rows: { case_id: string; due_date: string | null }[], weeks: string[], marginOf: Map<string, number>): (number | undefined)[] {
  const out: (number | undefined)[] = weeks.map(() => undefined);
  for (const r of rows) {
    const i = weekOf(r.due_date, weeks);
    const m = marginOf.get(r.case_id);
    if (i < 0 || m === undefined) continue;
    out[i] = Math.min(out[i] ?? Infinity, m);
  }
  return out;
}

function CaseRows({ rows, weeks, view, indent, marginOf }: {
  rows: TeamLoadRow[]; weeks: string[]; view: View; indent: string; marginOf?: Map<string, number>;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const sorted = [...rows].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  return sorted.map((l) => {
    const h = hoursByWeek([l], weeks);
    return (
      <tr key={`${l.user_id}:${l.case_id}`} className="bg-zinc-100/60 text-xs text-zinc-600">
        <td className={`py-1 pr-2 ${indent}`}>
          {l.title && l.owner_org_id === view.orgId ? (
            <Link href={view.caseHref(l.case_id)} onClick={view.leave} className="text-zinc-800 hover:underline">{l.title}</Link>
          ) : l.title ? (
            <span className="text-zinc-800">{l.title}</span>
          ) : (
            <span className="italic text-zinc-500">{t("planning.caseAt", { org: l.owner_org_name ?? "" })}</span>
          )}
          {l.due_date && <span className="ml-2 text-zinc-500">{format.date(l.due_date)}</span>}
        </td>
        <td className="px-2 text-right tabular-nums">{format.hoursUp(h.total)}</td>
        {h.weeks.map((m, i) => <WeekHours key={i} minutes={m} margin={marginOf?.get(l.case_id)} />)}
        <td className="px-2 text-right tabular-nums">{h.later ? format.hoursUp(h.later) : ""}</td>
        <td />
      </tr>
    );
  });
}

function lowest(plans: PoolPlan[]): MarginRow | null {
  let low: MarginRow | null = null;
  for (const p of plans) {
    const r = lowestMargin(p);
    if (r && (!low || r.margin < low.margin)) low = r;
  }
  return low;
}

function PeopleRows({ people, weeks, org, projectKey, projectLabel, view }: {
  people: Person[]; weeks: string[]; org: PlanningOrg;
  projectKey: (l: TeamLoadRow) => string; projectLabel: (l: TeamLoadRow) => string; view: View;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const total = weeks.map((_, i) => people.reduce((sum, p) => sum + p.weekly[i]!, 0));

  return (
    <tbody className="divide-y divide-zinc-100">
      {people.map((p) => {
        const isOpen = view.isOpen(p.id);
        const groups = new Map<string, TeamLoadRow[]>();
        for (const l of p.load) groups.set(projectKey(l), [...(groups.get(projectKey(l)) ?? []), l]);
        return (
          <Fragment key={p.id}>
            <tr className="hover:bg-zinc-50">
              <td className="whitespace-nowrap px-2 py-1.5">
                <button onClick={() => view.toggle(p.id)} className="mr-1 w-4 text-zinc-500" aria-expanded={isOpen}>{isOpen ? "▾" : "▸"}</button>
                <Link href={p.isOwn ? `/planning?user=${p.id}` : `/planning?user=${p.id}&org=${org.id}`} className="font-medium hover:underline">{p.name}</Link>
                {!p.isOwn && <span className="ml-2 text-xs text-zinc-500">{t("planning.engagementTime")}</span>}
              </td>
              <td className="px-2 text-right tabular-nums text-zinc-600">{format.hoursUp(p.hours.total)}</td>
              {p.weekly.map((m, i) => <td key={i} className="px-1 py-1 text-right"><Margin minutes={m} /></td>)}
              <td className="px-2 text-right tabular-nums text-zinc-500">{p.hours.later ? format.hoursUp(p.hours.later) : ""}</td>
              <td className="whitespace-nowrap px-2 text-right text-xs">
                {p.low && <span className={p.low.margin < 0 ? "text-red-700" : "text-emerald-700"}>
                  {signed(format, p.low.margin)} h · {format.date(p.low.day)}
                </span>}
              </td>
            </tr>
            {isOpen && p.lent.map((l) => {
              const sub = `${p.id}/lent:${l.org}`;
              const subOpen = view.isOpen(sub);
              return (
                <Fragment key={`lent:${l.org}`}>
                  <tr className="bg-zinc-50/60 text-xs text-zinc-600">
                    <td className="py-1 pl-6 pr-2 italic">
                      {l.load.length > 0 ? (
                        <button onClick={() => view.toggle(sub)} className="mr-1 w-4 not-italic text-zinc-500" aria-expanded={subOpen}>{subOpen ? "▾" : "▸"}</button>
                      ) : <span className="mr-1 inline-block w-4" />}
                      {t("planning.lentTo", { org: l.name })}
                    </td>
                    <td />
                    {l.weeks.map((m, i) => <td key={i} className="px-1 text-right tabular-nums italic">{m ? format.hoursUp(m) : ""}</td>)}
                    <td colSpan={2} />
                  </tr>
                  {subOpen && <CaseRows rows={l.load} weeks={weeks} view={view} indent="pl-14" />}
                </Fragment>
              );
            })}
            {isOpen && [...groups].map(([key, rows]) => {
              const h = hoursByWeek(rows, weeks);
              const sub = `${p.id}/${key}`;
              const subOpen = view.isOpen(sub);
              return (
                <Fragment key={key}>
                <tr className="bg-zinc-50/60 text-xs text-zinc-600">
                  <td className="py-1 pl-6 pr-2">
                    <button onClick={() => view.toggle(sub)} className="mr-1 w-4 text-zinc-500" aria-expanded={subOpen}>{subOpen ? "▾" : "▸"}</button>
                    {key.startsWith("p:")
                      ? <Link href={view.caseHref(key.slice(2))} onClick={view.leave} className="hover:underline">{projectLabel(rows[0]!)}</Link>
                      : projectLabel(rows[0]!)}
                  </td>
                  <td className="px-2 text-right tabular-nums">{format.hoursUp(h.total)}</td>
                  {(() => { const cm = cellMargins(rows, weeks, p.marginOf); return h.weeks.map((m, i) => <WeekHours key={i} minutes={m} margin={cm[i]} />); })()}
                  <td className="px-2 text-right tabular-nums">{h.later ? format.hoursUp(h.later) : ""}</td>
                  <td />
                </tr>
                {subOpen && <CaseRows rows={rows} weeks={weeks} view={view} indent="pl-14" marginOf={p.marginOf} />}
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}
      {people.length > 1 && (
        <tr className="border-t-2 border-zinc-300 font-medium">
          <td className="px-2 py-1.5">{t("planning.teamTotal")}</td>
          <td className="px-2 text-right tabular-nums text-zinc-600">{format.hoursUp(people.reduce((s, p) => s + p.hours.total, 0))}</td>
          {total.map((m, i) => <td key={i} className="px-1 py-1 text-right"><Margin minutes={m} /></td>)}
          <td colSpan={2} />
        </tr>
      )}
    </tbody>
  );
}

function ProjectRows({ projects, people, weeks, view }: { projects: Project[]; people: Person[]; weeks: string[]; view: View }) {
  const { t } = useTranslation();
  const format = useFormat();
  const byId = new Map(people.map((p) => [p.id, p]));

  return (
    <tbody className="divide-y divide-zinc-100">
      {projects.map((pr) => {
        const isOpen = view.isOpen(`pr/${pr.key}`);
        const ids = pr.lent ? people.filter((p) => p.lent.some((l) => l.org === pr.lent)).map((p) => p.id) : pr.load.map((l) => l.user_id);
        const members = [...new Set(ids)].map((id) => byId.get(id)).filter((p): p is Person => Boolean(p));
        const short = !pr.lent && members.some((p) => (p.low?.margin ?? 0) < 0);
        return (
          <Fragment key={pr.key}>
            <tr className="hover:bg-zinc-50">
              <td className="px-2 py-1.5">
                <button onClick={() => view.toggle(`pr/${pr.key}`)} className="mr-1 w-4 text-zinc-500" aria-expanded={isOpen}>{isOpen ? "▾" : "▸"}</button>
                {pr.key.startsWith("p:") ? (
                  <Link href={view.caseHref(pr.key.slice(2))} onClick={view.leave} className="font-medium hover:underline">{pr.label}</Link>
                ) : (
                  <span className={pr.lent ? "font-medium italic" : "font-medium"}>{pr.label}</span>
                )}
                <span className="ml-2 text-xs text-zinc-500">{t("planning.peopleCount", { count: members.length })}</span>
                {short && <span className="ml-2 rounded bg-red-100 px-1 text-xs text-red-800">{t("planning.someoneShort")}</span>}
              </td>
              <td className="px-2 text-right tabular-nums text-zinc-600">{pr.lent ? "" : format.hoursUp(pr.hours.total)}</td>
              {pr.hours.weeks.map((m, i) => <td key={i} className="px-1 text-right tabular-nums">{m ? format.hoursUp(m) : ""}</td>)}
              <td className="px-2 text-right tabular-nums text-zinc-500">{pr.hours.later ? format.hoursUp(pr.hours.later) : ""}</td>
              <td />
            </tr>
            {isOpen && members.map((p) => {
              const lentRow = pr.lent ? p.lent.find((l) => l.org === pr.lent) : undefined;
              const theirs = lentRow ? lentRow.load : pr.load.filter((l) => l.user_id === p.id);
              const h = lentRow ? { weeks: lentRow.weeks, later: 0, total: 0 } : hoursByWeek(theirs, weeks);
              const sub = `pr/${pr.key}/${p.id}`;
              const subOpen = theirs.length > 0 && view.isOpen(sub);
              return (
                <Fragment key={p.id}>
                <tr className="bg-zinc-50/60 text-xs text-zinc-600">
                  <td className="py-1 pl-6 pr-2">
                    {theirs.length === 0 ? <span className="mr-1 inline-block w-4" /> : (
                      <button onClick={() => view.toggle(sub)} className="mr-1 w-4 text-zinc-500" aria-expanded={subOpen}>{subOpen ? "▾" : "▸"}</button>
                    )}
                    {p.name}
                  </td>
                  <td className="px-2 text-right tabular-nums">{lentRow ? "" : format.hoursUp(h.total)}</td>
                  {(() => { const cm = lentRow ? [] : cellMargins(theirs, weeks, p.marginOf); return h.weeks.map((m, i) => <WeekHours key={i} minutes={m} margin={cm[i]} />); })()}
                  <td className="px-2 text-right tabular-nums">{h.later ? format.hoursUp(h.later) : ""}</td>
                  <td className="whitespace-nowrap px-2 text-right">
                    {p.low && <span className={p.low.margin < 0 ? "text-red-700" : "text-emerald-700"}>
                      {signed(format, p.low.margin)} h · {format.date(p.low.day)}
                    </span>}
                  </td>
                </tr>
                {subOpen && <CaseRows rows={theirs} weeks={weeks} view={view} indent="pl-14" marginOf={lentRow ? undefined : p.marginOf} />}
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}
      {projects.length === 0 && <tr><td className="px-2 py-2 text-zinc-500">{t("planning.nothingPlanned")}</td></tr>}
    </tbody>
  );
}

export function signed(format: ReturnType<typeof useFormat>, m: number) {
  return m < 0 ? `−${format.hoursUp(-m)}` : `+${format.hoursDown(m)}`;
}

export function Margin({ minutes }: { minutes: number }) {
  const format = useFormat();
  return (
    <span className={`inline-block min-w-10 rounded px-1 text-xs font-medium tabular-nums ${
      minutes < 0 ? "bg-red-100 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>
      {signed(format, minutes)}
    </span>
  );
}

function Seg({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`rounded-md px-3 py-1 ${active ? "bg-white shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}>
      {children}
    </button>
  );
}

