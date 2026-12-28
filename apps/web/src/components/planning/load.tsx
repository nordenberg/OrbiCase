"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { addDays, FREE_POOL, freeBy, hoursByWeek, isoWeek, lowestMargin, mondayOf, weeklyMargins, weekStarts, type MarginRow, type PoolPlan } from "@orbicase/shared";
import { Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { usePlan, WEEKS_AHEAD } from "@/lib/planning";
import type { PlanningLoadRow } from "@/lib/queries";
import { cellMargins, Margin as WeekMargin, signed, WeekHours } from "./team";

export { WEEKS_AHEAD } from "@/lib/planning";
const FREE_DAYS = 14; // "free the coming two weeks"

/** The lowest margin over the given pools (the day it falls on) and the free time the coming two weeks. */
function summary(plans: PoolPlan[], today: string) {
  let low: MarginRow | null = null;
  for (const p of plans) {
    const r = lowestMargin(p);
    if (r && (!low || r.margin < low.margin)) low = r;
  }
  const free = plans.reduce((sum, p) => sum + freeBy(p, addDays(today, FREE_DAYS - 1)), 0);
  return { low, free };
}

/** "2,8 h to spare until 31 Dec" (green) or "5 h short by 15 Jan" (red); optionally the free time ahead. */
export function Summary({ plans, today, showFree = true }: { plans: PoolPlan[]; today: string; showFree?: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { low, free } = summary(plans, today);
  return (
    <span className="text-sm">
      {!low
        ? <span className="text-zinc-600">{t("planning.nothingPlanned")}</span>
        : low.margin < 0
          ? <span className="font-medium text-red-700">{t("planning.shortBy", { hours: format.hoursUp(-low.margin), date: format.date(low.day) })}</span>
          : <span className="font-medium text-emerald-700">{t("planning.spareUntil", { hours: format.hoursDown(low.margin), date: format.date(low.day) })}</span>}
      {low && <span className="ml-1 text-zinc-600">({t("planning.workdaysCount", { count: low.workdays })})</span>}
      {showFree && <span className="ml-2 text-zinc-600">· {t("planning.freeNext", { hours: format.hoursDown(free) })}</span>}
    </span>
  );
}

/** A margin: "+12 h" in green, "−4 h" on red – the one thing to see at a glance. */
function Margin({ minutes, large = false }: { minutes: number; large?: boolean }) {
  const format = useFormat();
  const size = large ? "text-lg" : "";
  return minutes < 0
    ? <span className={`rounded bg-red-100 px-1.5 font-semibold tabular-nums text-red-800 ${size}`}>−{format.hoursUp(-minutes)} h</span>
    : <span className={`px-1.5 font-semibold tabular-nums text-emerald-700 ${size}`}>+{format.hoursDown(minutes)} h</span>;
}

/** The top of the card: the lowest margin (when, how many workdays) and the free time the coming two weeks. */
function Overview({ plans, today }: { plans: PoolPlan[]; today: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { low, free } = summary(plans, today);
  return (
    <div className="flex flex-wrap gap-x-10 gap-y-2 border-b border-zinc-200 px-4 py-3">
      <div>
        <div className="text-xs text-zinc-500">{t("planning.lowestMargin")}</div>
        {low ? (
          <div className="flex items-baseline gap-2">
            <Margin minutes={low.margin} large />
            <span className="text-sm text-zinc-600">
              {t("planning.untilDay", { date: `${format.weekday(low.day)} ${format.date(low.day)}` })} · {t("planning.workdaysCount", { count: low.workdays })}
            </span>
          </div>
        ) : <div className="text-sm text-zinc-600">{t("planning.nothingPlanned")}</div>}
      </div>
      <div>
        <div className="text-xs text-zinc-500">{t("planning.freeTwoWeeks")}</div>
        <div className="text-lg font-semibold tabular-nums text-zinc-800">{format.hoursDown(free)} h</div>
      </div>
    </div>
  );
}

/**
 * The person's load exactly as their row in the team planning (decision 2026-12-28): one row per
 * pool – each customer with an engagement, and the rest of the time (named after the own
 * organization) – with the balance per week (green, or red when a deadline that week does not fit),
 * time left, later and the lowest margin with its day. A row unfolds into its projects (hours per
 * week in the deadline's week, red with what is short), a project into its cases.
 */
function PoolWeekTable({ plans, load, pools, today, poolName }: {
  plans: Map<string, PoolPlan>; load: PlanningLoadRow[]; pools: string[]; today: string; poolName: (pool: string) => string;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const weeks = useMemo(() => weekStarts(today, WEEKS_AHEAD), [today]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const rows = pools.map((pool) => {
    const plan = plans.get(pool)!;
    const work = load.filter((l) => (l.pool_org ?? FREE_POOL) === pool);
    const marginOf = new Map<string, number>();
    for (const r of plan.margins) for (const c of r.cases) marginOf.set(c, r.margin);
    return { pool, plan, work, marginOf, weekly: weeklyMargins(plan, weeks), low: lowestMargin(plan), hours: hoursByWeek(work, weeks) };
  });
  const total = weeks.map((_, i) => rows.reduce((sum, r) => sum + r.weekly[i]!, 0));
  // Projects as in the team planning; cases outside a project per organization.
  const groupOf = (l: PlanningLoadRow, orgs: number) =>
    l.project_id && l.project_title ? { key: `p:${l.project_id}`, label: l.project_title, href: `/cases/${l.project_id}` }
      : { key: `o:${l.owner_org_id}`, href: null,
          label: orgs > 1 ? t("planning.atOrg", { org: l.owner_is_personal ? t("caseOrg.private") : (l.owner_org_name ?? "") }) : t("planning.otherCases") };

  return (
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
            <th className="px-2 text-right font-normal">{t("planning.lowest")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {rows.map((r) => {
            const isOpen = open.has(r.pool);
            const orgs = new Set(r.work.filter((l) => !(l.project_id && l.project_title)).map((l) => l.owner_org_id)).size;
            const groups = new Map<string, { label: string; href: string | null; rows: PlanningLoadRow[] }>();
            for (const l of r.work) {
              const g = groupOf(l, orgs);
              groups.set(g.key, { label: g.label, href: g.href, rows: [...(groups.get(g.key)?.rows ?? []), l] });
            }
            return (
              <Fragment key={r.pool}>
                <tr className="hover:bg-zinc-50">
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <button type="button" onClick={() => toggle(r.pool)} className="mr-1 w-4 text-zinc-500" aria-expanded={isOpen}>{isOpen ? "▾" : "▸"}</button>
                    <button type="button" onClick={() => toggle(r.pool)} className="font-medium hover:underline">{poolName(r.pool)}</button>
                  </td>
                  <td className="px-2 text-right tabular-nums text-zinc-600">{format.hoursUp(r.hours.total)}</td>
                  {r.weekly.map((m, i) => <td key={i} className="px-1 py-1 text-right"><WeekMargin minutes={m} /></td>)}
                  <td className="px-2 text-right tabular-nums text-zinc-500">{r.hours.later ? format.hoursUp(r.hours.later) : ""}</td>
                  <td className="whitespace-nowrap px-2 text-right text-xs">
                    {r.low && <span className={r.low.margin < 0 ? "text-red-700" : "text-emerald-700"}>
                      {signed(format, r.low.margin)} h · {format.date(r.low.day)}
                    </span>}
                  </td>
                </tr>
                {isOpen && [...groups].map(([key, g]) => {
                  const h = hoursByWeek(g.rows, weeks);
                  const cm = cellMargins(g.rows, weeks, r.marginOf);
                  const sub = `${r.pool}/${key}`;
                  const subOpen = open.has(sub);
                  return (
                    <Fragment key={key}>
                      <tr className="bg-zinc-50/60 text-xs text-zinc-600">
                        <td className="py-1 pl-6 pr-2">
                          <button type="button" onClick={() => toggle(sub)} className="mr-1 w-4 text-zinc-500" aria-expanded={subOpen}>{subOpen ? "▾" : "▸"}</button>
                          {g.href ? <Link href={g.href} className="hover:underline">{g.label}</Link> : g.label}
                        </td>
                        <td className="px-2 text-right tabular-nums">{format.hoursUp(h.total)}</td>
                        {h.weeks.map((m, i) => <WeekHours key={i} minutes={m} margin={cm[i]} />)}
                        <td className="px-2 text-right tabular-nums">{h.later ? format.hoursUp(h.later) : ""}</td>
                        <td />
                      </tr>
                      {subOpen && [...g.rows].sort((x, y) => (x.due_date ?? "9999").localeCompare(y.due_date ?? "9999")).map((l) => {
                        const ch = hoursByWeek([l], weeks);
                        return (
                          <tr key={l.case_id} className="bg-zinc-100/60 text-xs text-zinc-600">
                            <td className="py-1 pl-14 pr-2">
                              {l.title
                                ? <Link href={`/cases/${l.case_id}`} className="text-zinc-800 hover:underline">{l.title}</Link>
                                : <span className="italic text-zinc-500">{t("planning.caseAt", { org: l.owner_org_name ?? "" })}</span>}
                              {l.due_date && <span className="ml-2 text-zinc-500">{format.date(l.due_date)}</span>}
                            </td>
                            <td className="px-2 text-right tabular-nums">{format.hoursUp(ch.total)}</td>
                            {ch.weeks.map((m, i) => <WeekHours key={i} minutes={m} margin={r.marginOf.get(l.case_id)} />)}
                            <td className="px-2 text-right tabular-nums">{ch.later ? format.hoursUp(ch.later) : ""}</td>
                            <td />
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </Fragment>
            );
          })}
          {rows.length > 1 && (
            <tr className="border-t-2 border-zinc-300 font-medium">
              <td className="px-2 py-1.5">{t("planning.total")}</td>
              <td className="px-2 text-right tabular-nums text-zinc-600">{format.hoursUp(rows.reduce((sum, r) => sum + r.hours.total, 0))}</td>
              {total.map((m, i) => <td key={i} className="px-1 py-1 text-right"><WeekMargin minutes={m} /></td>)}
              <td colSpan={2} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The load card: for every deadline, the margin – the time from today up to it minus the remaining
 * time in everything due by then – per pool. With org: a customer's view of its engagement.
 * Clean on purpose (decision 2026-12-28): the lowest margin and the free time on top, then the
 * person's rows of the team planning – one per organization; the explanation at the bottom.
 */
export function LoadCard({ user, org = null, poolName }: { user: string; org?: string | null; poolName: (pool: string) => string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const { plans, load, error, today } = usePlan(user, org);
  const pools = useMemo(
    () => [...(plans?.keys() ?? [])].sort((a, b) => (a === FREE_POOL ? -1 : b === FREE_POOL ? 1 : poolName(a).localeCompare(poolName(b)))),
    [plans, poolName],
  );
  const byId = new Map(load.map((l) => [l.case_id, l]));
  const undated = plans ? [...plans.values()].flatMap((p) => p.undated) : [];
  const horizon = addDays(mondayOf(today), WEEKS_AHEAD * 7 - 1);

  return (
    <Card title={t("planning.load")} padding="none">
      {error && <p className="px-4 py-2 text-sm text-red-600">{errorText(error)}</p>}
      {plans && pools.length > 0 && <Overview plans={[...plans.values()]} today={today} />}
      {plans && pools.map((pool) => {
        const short = [...plans.get(pool)!.short].filter(([d]) => d <= horizon).reduce((sum, [, m]) => sum + m, 0);
        return short > 0 && (
          <p key={pool} className="mx-4 mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
            {t("planning.short", { pool: poolName(pool), hours: format.hoursUp(short) })}
          </p>
        );
      })}
      {plans && pools.length > 0 && <PoolWeekTable plans={plans} load={load} pools={pools} today={today} poolName={poolName} />}
      {plans && pools.length === 0 && <p className="px-4 py-3 text-sm text-zinc-500">{t("planning.nothingPlanned")}</p>}
      <div className="space-y-1 border-t border-zinc-200 bg-zinc-50 px-4 py-2 text-xs text-zinc-500">
        {plans && undated.length > 0 && (
          <p>
            {t("planning.undated", {
              count: undated.length,
              hours: format.hours(undated.reduce((sum, id) => sum + (byId.get(id)?.remaining_minutes ?? 0), 0)),
            })}
          </p>
        )}
        <p>{t("planning.loadHelp")}</p>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------


/** Time left in a case, "10 h (−2)" on red when that much does not fit before its deadline. */
export function RemainingHours({ minutes, missing }: { minutes: number; missing: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  if (!missing) return <span className="shrink-0 text-xs tabular-nums text-zinc-600">{t("case.hoursValue", { hours: format.hours(minutes) })}</span>;
  return (
    <span title={t("planning.missingHint", { hours: format.hoursUp(missing) })}
      className="shrink-0 rounded bg-red-100 px-1 text-xs font-medium tabular-nums text-red-800">
      {t("case.hoursValue", { hours: format.hours(minutes) })} (−{format.hoursUp(missing)})
    </span>
  );
}
