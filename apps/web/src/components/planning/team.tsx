"use client";

import Link from "next/link";
import { Fragment, useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  hoursByWeek, isoWeek, lowestMargin, planByPool, planningRange, todayIso, weeklyMargins, weekStarts,
  type MarginRow, type PoolPlan,
} from "@orbicase/shared";
import { Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { usePlanningPeople, useTeamLoad, useTeamTime, type PlanningOrg, type TeamLoadRow } from "@/lib/queries";

const WEEKS = 8;

type Person = {
  id: string;
  name: string;
  isOwn: boolean;
  load: TeamLoadRow[];
  weekly: number[];           // lowest margin per week, over the person's pools
  low: MarginRow | null;      // lowest margin ahead
  hours: ReturnType<typeof hoursByWeek>;
};
type Project = { key: string; label: string; load: TeamLoadRow[]; hours: ReturnType<typeof hoursByWeek>; firstDue: string };

/**
 * Team planning (3.H.5, decision 2026-12-26): people × weeks with each week's lowest margin, a
 * person unfolds into their projects' hours per week; projects × weeks with hours, a project
 * unfolds into its people. Hours count in their deadline's week. The admin sees project names and
 * hours, not the contents; work at other organizations shows as "at <organization>".
 */
export function TeamPlanning({ org }: { org: PlanningOrg }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const [tab, setTab] = useState<"people" | "projects">("people");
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
      const mine = load.data.filter((l) => l.user_id === id);
      const plans = [...planByPool(time.data.filter((r) => r.user_id === id), mine, today).values()];
      const perPool = plans.map((p) => weeklyMargins(p, weeks));
      const weekly = weeks.map((_, i) => Math.min(...perPool.map((w) => w[i]!)));
      const low = lowest(plans);
      const name = names.data?.find((p) => p.user_id === id)?.display_name ?? "…";
      const isOwn = mine[0]?.is_own ?? names.data?.find((p) => p.user_id === id)?.is_own ?? true;
      return { id, name, isOwn, load: mine, weekly, low, hours: hoursByWeek(mine, weeks) };
    }).sort((a, b) => (a.low?.margin ?? Infinity) - (b.low?.margin ?? Infinity) || a.name.localeCompare(b.name));
  }, [load.data, time.data, names.data, today, weeks]);

  const projects = useMemo<Project[]>(() => {
    const groups = new Map<string, TeamLoadRow[]>();
    for (const l of load.data ?? []) groups.set(projectKey(l), [...(groups.get(projectKey(l)) ?? []), l]);
    return [...groups].map(([key, rows]) => ({
      key, label: projectLabel(rows[0]!), load: rows, hours: hoursByWeek(rows, weeks),
      firstDue: rows.reduce((m, r) => (r.due_date && r.due_date < m ? r.due_date : m), "9999"),
    })).sort((a, b) => (a.key === "other" ? 1 : b.key === "other" ? -1 : a.firstDue.localeCompare(b.firstDue)));
  }, [load.data, weeks, projectKey, projectLabel]);

  const error = load.error ?? time.error ?? names.error;

  return (
    <Card padding="none" title={t("planning.teamPlanning")} meta={org.name}
      actions={(
        <div className="flex gap-1 rounded-lg bg-zinc-300 p-0.5 text-xs" role="group">
          <Seg active={tab === "people"} onClick={() => setTab("people")}>{t("planning.byPeople")}</Seg>
          <Seg active={tab === "projects"} onClick={() => setTab("projects")}>{t("planning.byProjects")}</Seg>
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
              ? <PeopleRows people={people} weeks={weeks} org={org} projectKey={projectKey} projectLabel={projectLabel} />
              : <ProjectRows projects={projects} people={people} weeks={weeks} />}
          </table>
          {people.length === 0 && <p className="px-2 py-2 text-sm text-zinc-500">{t("planning.noPeople")}</p>}
        </div>
      )}
    </Card>
  );
}

function lowest(plans: PoolPlan[]): MarginRow | null {
  let low: MarginRow | null = null;
  for (const p of plans) {
    const r = lowestMargin(p);
    if (r && (!low || r.margin < low.margin)) low = r;
  }
  return low;
}

function PeopleRows({ people, weeks, org, projectKey, projectLabel }: {
  people: Person[]; weeks: string[]; org: PlanningOrg;
  projectKey: (l: TeamLoadRow) => string; projectLabel: (l: TeamLoadRow) => string;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const total = weeks.map((_, i) => people.reduce((sum, p) => sum + p.weekly[i]!, 0));

  return (
    <tbody className="divide-y divide-zinc-100">
      {people.map((p) => {
        const isOpen = open.has(p.id);
        const groups = new Map<string, TeamLoadRow[]>();
        for (const l of p.load) groups.set(projectKey(l), [...(groups.get(projectKey(l)) ?? []), l]);
        return (
          <Fragment key={p.id}>
            <tr className="hover:bg-zinc-50">
              <td className="whitespace-nowrap px-2 py-1.5">
                <button onClick={() => toggle(p.id)} className="mr-1 w-4 text-zinc-500" aria-expanded={isOpen}>{isOpen ? "▾" : "▸"}</button>
                <Link href={p.isOwn ? `/planning?user=${p.id}` : `/planning?user=${p.id}&org=${org.id}`} className="font-medium hover:underline">{p.name}</Link>
                {!p.isOwn && <span className="ml-2 text-xs text-zinc-500">{t("planning.engagementTime")}</span>}
              </td>
              <td className="px-2 text-right tabular-nums text-zinc-600">{format.hours(p.hours.total)}</td>
              {p.weekly.map((m, i) => <td key={i} className="px-1 py-1 text-right"><Margin minutes={m} /></td>)}
              <td className="px-2 text-right tabular-nums text-zinc-500">{p.hours.later ? format.hours(p.hours.later) : ""}</td>
              <td className="whitespace-nowrap px-2 text-right text-xs">
                {p.low && <span className={p.low.margin < 0 ? "text-red-700" : "text-emerald-700"}>
                  {signed(format, p.low.margin)} h · {format.date(p.low.day)}
                </span>}
              </td>
            </tr>
            {isOpen && [...groups].map(([key, rows]) => {
              const h = hoursByWeek(rows, weeks);
              return (
                <tr key={key} className="bg-zinc-50/60 text-xs text-zinc-600">
                  <td className="py-1 pl-9 pr-2">{projectLabel(rows[0]!)}</td>
                  <td className="px-2 text-right tabular-nums">{format.hours(h.total)}</td>
                  {h.weeks.map((m, i) => <td key={i} className="px-1 text-right tabular-nums">{m ? format.hours(m) : ""}</td>)}
                  <td className="px-2 text-right tabular-nums">{h.later ? format.hours(h.later) : ""}</td>
                  <td />
                </tr>
              );
            })}
          </Fragment>
        );
      })}
      {people.length > 1 && (
        <tr className="border-t-2 border-zinc-300 font-medium">
          <td className="px-2 py-1.5">{t("planning.teamTotal")}</td>
          <td className="px-2 text-right tabular-nums text-zinc-600">{format.hours(people.reduce((s, p) => s + p.hours.total, 0))}</td>
          {total.map((m, i) => <td key={i} className="px-1 py-1 text-right"><Margin minutes={m} /></td>)}
          <td colSpan={2} />
        </tr>
      )}
    </tbody>
  );
}

function ProjectRows({ projects, people, weeks }: { projects: Project[]; people: Person[]; weeks: string[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const byId = new Map(people.map((p) => [p.id, p]));

  return (
    <tbody className="divide-y divide-zinc-100">
      {projects.map((pr) => {
        const isOpen = open.has(pr.key);
        const members = [...new Set(pr.load.map((l) => l.user_id))].map((id) => byId.get(id)).filter((p): p is Person => Boolean(p));
        const short = members.some((p) => (p.low?.margin ?? 0) < 0);
        return (
          <Fragment key={pr.key}>
            <tr className="hover:bg-zinc-50">
              <td className="px-2 py-1.5">
                <button onClick={() => toggle(pr.key)} className="mr-1 w-4 text-zinc-500" aria-expanded={isOpen}>{isOpen ? "▾" : "▸"}</button>
                <span className="font-medium">{pr.label}</span>
                <span className="ml-2 text-xs text-zinc-500">{t("planning.peopleCount", { count: members.length })}</span>
                {short && <span className="ml-2 rounded bg-red-100 px-1 text-xs text-red-800">{t("planning.someoneShort")}</span>}
              </td>
              <td className="px-2 text-right tabular-nums text-zinc-600">{format.hours(pr.hours.total)}</td>
              {pr.hours.weeks.map((m, i) => <td key={i} className="px-1 text-right tabular-nums">{m ? format.hours(m) : ""}</td>)}
              <td className="px-2 text-right tabular-nums text-zinc-500">{pr.hours.later ? format.hours(pr.hours.later) : ""}</td>
              <td />
            </tr>
            {isOpen && members.map((p) => {
              const h = hoursByWeek(pr.load.filter((l) => l.user_id === p.id), weeks);
              return (
                <tr key={p.id} className="bg-zinc-50/60 text-xs text-zinc-600">
                  <td className="py-1 pl-9 pr-2">{p.name}</td>
                  <td className="px-2 text-right tabular-nums">{format.hours(h.total)}</td>
                  {h.weeks.map((m, i) => (
                    <td key={i} className={`px-1 text-right tabular-nums ${m && p.weekly[i]! < 0 ? "font-medium text-red-700" : ""}`}>
                      {m ? format.hours(m) : ""}
                    </td>
                  ))}
                  <td className="px-2 text-right tabular-nums">{h.later ? format.hours(h.later) : ""}</td>
                  <td className="whitespace-nowrap px-2 text-right">
                    {p.low && <span className={p.low.margin < 0 ? "text-red-700" : "text-emerald-700"}>
                      {signed(format, p.low.margin)} h · {format.date(p.low.day)}
                    </span>}
                  </td>
                </tr>
              );
            })}
          </Fragment>
        );
      })}
      {projects.length === 0 && <tr><td className="px-2 py-2 text-zinc-500">{t("planning.nothingPlanned")}</td></tr>}
    </tbody>
  );
}

function signed(format: ReturnType<typeof useFormat>, m: number) {
  return m < 0 ? `−${format.hoursUp(-m)}` : `+${format.hoursDown(m)}`;
}

function Margin({ minutes }: { minutes: number }) {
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

