"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { addDays, FREE_POOL, freeBy, lowestMargin, mondayOf, type MarginRow, type PoolPlan } from "@orbicase/shared";
import { Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { usePlan, WEEKS_AHEAD } from "@/lib/planning";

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

const FIRST_ROWS = 10;

/** One pool's deadlines: date, workdays left, margin. The first ten, the rest on request. */
function PoolTable({ plan, name, title, horizon }: { plan: PoolPlan; name: string; title: string | null; horizon: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [all, setAll] = useState(false);
  const short = [...plan.short].filter(([d]) => d <= horizon).reduce((sum, [, m]) => sum + m, 0);
  const low = lowestMargin(plan);
  const rows = plan.margins.slice(0, all ? MAX_ROWS : FIRST_ROWS);
  const hidden = Math.min(plan.margins.length, MAX_ROWS) - rows.length;
  return (
    <section className="border-b border-zinc-200 last:border-b-0">
      {title !== null && (
        <div className="flex items-center justify-between gap-2 bg-zinc-50 px-4 py-1.5 text-sm">
          <span className="font-medium text-zinc-800">{title}</span>
          {low && <Margin minutes={low.margin} />}
        </div>
      )}
      {short > 0 && <p className="mx-4 mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{t("planning.short", { pool: name, hours: format.hoursUp(short) })}</p>}
      {plan.margins.length === 0 ? (
        <p className="px-4 py-3 text-sm text-zinc-500">{t("planning.nothingPlanned")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-zinc-500">
              <th className="px-4 py-1.5 text-left font-normal">{t("planning.deadline")}</th>
              <th className="py-1.5 text-right font-normal">{t("planning.workdaysLeft")}</th>
              <th className="px-4 py-1.5 text-right font-normal">{t("planning.margin")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 border-t border-zinc-100">
            {rows.map((r) => (
              <tr key={r.day} className={r.margin < 0 ? "bg-red-50/40" : ""}>
                <td className="whitespace-nowrap px-4 py-1.5 tabular-nums">
                  <span className="inline-block w-9 text-zinc-500">{format.weekday(r.day)}</span>{format.date(r.day)}
                </td>
                <td className="py-1.5 text-right tabular-nums text-zinc-600">{r.workdays}</td>
                <td className="px-4 py-1.5 text-right"><Margin minutes={r.margin} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(hidden > 0 || all) && plan.margins.length > FIRST_ROWS && (
        <button type="button" onClick={() => setAll(!all)}
          className="w-full border-t border-zinc-100 py-1.5 text-xs text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900">
          {all ? t("planning.showFewer") : t("planning.showMoreRows", { count: hidden })}
        </button>
      )}
      {all && plan.margins.length > MAX_ROWS && (
        <p className="px-4 pb-2 text-xs text-zinc-500">{t("planning.moreRows", { count: plan.margins.length - MAX_ROWS })}</p>
      )}
    </section>
  );
}

/**
 * The load card: for every deadline, the margin – the time from today up to it minus the remaining
 * time in everything due by then – per pool. With org: a customer's view of its engagement.
 * Clean on purpose (decision 2026-12-28): the lowest margin and the free time on top, one table per
 * pool with only date, workdays and margin, minus on red; the explanation at the bottom.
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
      {plans && pools.map((pool) => (
        <PoolTable key={pool} plan={plans.get(pool)!} horizon={horizon} name={poolName(pool)}
          title={pools.length > 1 || org ? poolName(pool) : null} />
      ))}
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
