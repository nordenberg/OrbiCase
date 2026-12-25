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
          ? <span className="font-medium text-red-700">{t("planning.shortBy", { hours: format.hours(-low.margin), date: format.date(low.day) })}</span>
          : <span className="font-medium text-emerald-700">{t("planning.spareUntil", { hours: format.hours(low.margin), date: format.date(low.day) })}</span>}
      {showFree && <span className="ml-2 text-zinc-600">· {t("planning.freeNext", { hours: format.hours(free) })}</span>}
    </span>
  );
}

/**
 * The load card: for every deadline, the time from today up to it minus the remaining time in
 * everything due by then, per pool. With org: a customer's view of its engagement.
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
            {short > 0 && <p className="mt-1 text-xs text-amber-900">{t("planning.short", { pool: poolName(pool), hours: format.hours(short) })}</p>}
            {plan.margins.length === 0
              ? <p className="mt-1 text-sm text-zinc-500">{t("planning.nothingPlanned")}</p>
              : (
                <div className="mt-1 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-zinc-500">
                        <th className="py-1 pr-3 text-left font-normal">{t("planning.deadline")}</th>
                        <th className="py-1 pr-3 text-left font-normal">{t("planning.cases")}</th>
                        <th className="py-1 pl-3 text-right font-normal">{t("planning.availableToDay")}</th>
                        <th className="py-1 pl-3 text-right font-normal">{t("planning.dueToDay")}</th>
                        <th className="py-1 pl-3 text-right font-normal">{t("planning.margin")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {plan.margins.slice(0, MAX_ROWS).map((r) => (
                        <tr key={r.day} className="align-top">
                          <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{format.weekday(r.day)} {format.date(r.day)}</td>
                          <td className="py-1.5 pr-3">
                            {r.cases.map((id) => {
                              const c = byId.get(id);
                              return (
                                <div key={id} className="flex justify-between gap-2">
                                  {c?.title ? <Link href={`/cases/${id}`} className="hover:underline">{c.title}</Link>
                                    : <span className="text-zinc-500">{t("planning.hiddenCase")}</span>}
                                  <RemainingHours minutes={c?.remaining_minutes ?? 0} missing={plan.missing.get(id) ?? 0} />
                                </div>
                              );
                            })}
                          </td>
                          <td className="py-1.5 pl-3 text-right tabular-nums text-zinc-600">{format.hours(r.available)} h</td>
                          <td className="py-1.5 pl-3 text-right tabular-nums text-zinc-600">{format.hours(r.due)} h</td>
                          <td className={`py-1.5 pl-3 text-right font-medium tabular-nums ${r.margin < 0 ? "text-red-700" : "text-emerald-700"}`}>
                            {r.margin < 0 ? "−" : "+"}{format.hours(Math.abs(r.margin))} h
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
 * The team of an organization I administer: per person the first deadline that does not hold and
 * the free time the coming two weeks. People who plan here are shown with all their time;
 * consultants with an engagement with its time; others can be offered an engagement.
 */
export function TeamCard({ org, me }: { org: PlanningOrg; me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const people = usePlanningPeople(org.id);
  const engagements = useEngagements({ org: org.id });
  const [proposing, setProposing] = useState<string | null>(null);

  return (
    <Card title={t("planning.team")} meta={org.name} padding="none">
      <p className="px-4 pt-3 text-sm text-zinc-500">{t("planning.teamHelp")}</p>
      {(people.error || engagements.error) && <p className="px-4 py-2 text-sm text-red-600">{errorText(people.error ?? engagements.error)}</p>}
      <div className="overflow-x-auto px-4 py-3">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-zinc-100">
            {people.data?.length === 0 && <tr><td className="py-2 text-zinc-500">{t("planning.noPeople")}</td></tr>}
            {people.data?.map((p) => {
              const own = engagements.data?.filter((e) => e.user_id === p.user_id) ?? [];
              const active = own.some((e) => e.accepted_at);
              const href = p.user_id === me ? "/planning" : p.is_own ? `/planning?user=${p.user_id}` : `/planning?user=${p.user_id}&org=${org.id}`;
              return (
                <tr key={p.user_id} className="align-top">
                  <td className="whitespace-nowrap py-1.5 pr-3">
                    {p.is_own || active ? <Link href={href} className="font-medium hover:underline">{p.display_name}</Link>
                      : <span className="font-medium">{p.display_name}</span>}
                    {!p.is_own && active && <span className="ml-2 text-xs text-zinc-500">{t("planning.engagementTime")}</span>}
                  </td>
                  {p.is_own || active
                    ? <TeamRow user={p.user_id} org={p.is_own ? null : org.id} />
                    : (
                      <td className="py-1.5 text-xs text-zinc-500">
                        <span className="mr-2">{t("planning.otherOwn")}</span>
                        {own[0] ? <EngagementStatus e={own[0]} />
                          : proposing !== p.user_id && <BarButton onClick={() => setProposing(p.user_id)}>{t("planning.proposeEngagement")}</BarButton>}
                        {proposing === p.user_id && (
                          <EngagementForm user={p.user_id} org={org.id} onDone={() => setProposing(null)} />
                        )}
                      </td>
                    )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function TeamRow({ user, org }: { user: string; org: string | null }) {
  const errorText = useErrorText();
  const { plans, error, today } = usePlan(user, org);
  if (error) return <td className="py-1.5 text-xs text-red-600">{errorText(error)}</td>;
  return <td className="py-1.5">{plans && <Summary plans={[...plans.values()]} today={today} />}</td>;
}

/** Time left in a case, "10 h (−2)" on red when that much does not fit before its deadline. */
export function RemainingHours({ minutes, missing }: { minutes: number; missing: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  if (!missing) return <span className="shrink-0 text-xs tabular-nums text-zinc-600">{t("case.hoursValue", { hours: format.hours(minutes) })}</span>;
  return (
    <span title={t("planning.missingHint", { hours: format.hours(missing) })}
      className="shrink-0 rounded bg-red-100 px-1 text-xs font-medium tabular-nums text-red-800">
      {t("case.hoursValue", { hours: format.hours(minutes) })} (−{format.hours(missing)})
    </span>
  );
}
