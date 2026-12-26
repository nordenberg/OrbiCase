"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { addDays, FREE_POOL, freeBy, lowestMargin, mondayOf, type MarginRow, type PoolPlan } from "@orbicase/shared";
import { BarButton, Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { usePlan, WEEKS_AHEAD } from "@/lib/planning";
import { useEngagements, usePlanningPeople, type PlanningOrg } from "@/lib/queries";
import { EngagementForm, EngagementStatus } from "./engagements";

export { WEEKS_AHEAD } from "@/lib/planning";
const FREE_DAYS = 14; // "free the coming two weeks"
const MAX_ROWS = 25;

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

/**
 * The load card: for every deadline, the margin – the time from today up to it minus the remaining
 * time in everything due by then – per pool. With org: a customer's view of its engagement.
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
      <p className="px-4 pt-3 text-sm text-zinc-500">{t("planning.loadHelp")}</p>
      {error && <p className="px-4 py-2 text-sm text-red-600">{errorText(error)}</p>}
      {plans && pools.length > 0 && <div className="px-4 pt-2"><Summary plans={[...plans.values()]} today={today} /></div>}
      {plans && pools.map((pool) => {
        const plan = plans.get(pool)!;
        const short = [...plan.short].filter(([d]) => d <= horizon).reduce((sum, [, m]) => sum + m, 0);
        return (
          <section key={pool} className="px-4 py-3">
            {(pools.length > 1 || org) && (
              <h3 className="flex flex-wrap items-baseline justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-700">
                {poolName(pool)}
                {pools.length > 1 && <span className="font-normal normal-case tracking-normal"><Summary plans={[plan]} today={today} /></span>}
              </h3>
            )}
            {short > 0 && <p className="mt-1 text-xs text-amber-900">{t("planning.short", { pool: poolName(pool), hours: format.hoursUp(short) })}</p>}
            {plan.margins.length === 0
              ? <p className="mt-1 text-sm text-zinc-500">{t("planning.nothingPlanned")}</p>
              : (
                <div className="mt-1">
                  <table className="text-sm">
                    <thead>
                      <tr className="text-xs text-zinc-500">
                        <th className="py-1 pr-6 text-left font-normal">{t("planning.deadline")}</th>
                        <th className="py-1 pr-6 text-right font-normal">{t("planning.workdaysLeft")}</th>
                        <th className="py-1 text-right font-normal">{t("planning.margin")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {plan.margins.slice(0, MAX_ROWS).map((r) => (
                        <tr key={r.day}>
                          <td className="whitespace-nowrap py-1 pr-6 tabular-nums">{format.weekday(r.day)} {format.date(r.day)}</td>
                          <td className="py-1 pr-6 text-right tabular-nums text-zinc-600">{r.workdays}</td>
                          <td className={`py-1 text-right font-medium tabular-nums ${r.margin < 0 ? "text-red-700" : "text-emerald-700"}`}>
                            {r.margin < 0 ? `−${format.hoursUp(-r.margin)}` : `+${format.hoursDown(r.margin)}`} h
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {plan.margins.length > MAX_ROWS && (
                    <p className="mt-1 text-xs text-zinc-500">{t("planning.moreRows", { count: plan.margins.length - MAX_ROWS })}</p>
                  )}
                </div>
              )}
          </section>
        );
      })}
      {plans && undated.length > 0 && (
        <p className="border-t border-zinc-200 px-4 py-2 text-xs text-zinc-500">
          {t("planning.undated", {
            count: undated.length,
            hours: format.hours(undated.reduce((sum, id) => sum + (byId.get(id)?.remaining_minutes ?? 0), 0)),
          })}
        </p>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

/**
 * An organization I administer, on my planning page: the way to its team planning, and the members
 * with another own organization, who can be offered an engagement.
 */
export function TeamCard({ org }: { org: PlanningOrg }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const people = usePlanningPeople(org.id);
  const engagements = useEngagements({ org: org.id });
  const [proposing, setProposing] = useState<string | null>(null);
  const others = (people.data ?? []).filter((p) => !p.is_own);

  return (
    <Card title={t("planning.team")} meta={org.name}
      actions={<Link href={`/planning/team?org=${org.id}`} className="text-xs font-medium text-zinc-700 hover:underline">{t("planning.openTeam")}</Link>}>
      <p className="text-sm text-zinc-500">{t("planning.teamHelp")}</p>
      {(people.error || engagements.error) && <p className="mt-2 text-sm text-red-600">{errorText(people.error ?? engagements.error)}</p>}
      {others.length > 0 && (
        <>
          <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-zinc-600">{t("planning.otherMembers")}</h3>
          <ul className="mt-1 divide-y divide-zinc-100 text-sm">
            {others.map((p) => {
              const e = engagements.data?.find((x) => x.user_id === p.user_id);
              return (
                <li key={p.user_id} className="py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{p.display_name}</span>
                    {e ? <EngagementStatus e={e} />
                      : proposing !== p.user_id && <BarButton onClick={() => setProposing(p.user_id)}>{t("planning.proposeEngagement")}</BarButton>}
                  </div>
                  {proposing === p.user_id && <EngagementForm user={p.user_id} org={org.id} onDone={() => setProposing(null)} />}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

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
