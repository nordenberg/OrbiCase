"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addDays, bookedOn, FREE_POOL, isoWeek, mondayOf, planByPool, planningRange, todayIso, type PoolPlan,
} from "@orbicase/shared";
import { BarButton, Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  useEngagements, usePlanningLoad, usePlanningPeople, usePlanningTime, type PlanningLoadRow, type PlanningOrg,
} from "@/lib/queries";
import { EngagementForm, EngagementStatus } from "./engagements";

export const WEEKS_AHEAD = 6;

/** A person's plan: their open work placed as late as possible, per pool (free time, engagements). */
function usePlan(user: string, org: string | null) {
  const today = todayIso();
  const load = usePlanningLoad(user, org);
  const range = planningRange(today, load.data ?? [], WEEKS_AHEAD);
  const time = usePlanningTime(user, range.from, range.to, org, load.isSuccess);
  const plans = useMemo(
    () => (time.data && load.data ? planByPool(time.data, load.data, today) : null),
    [time.data, load.data, today],
  );
  return { plans, load: load.data ?? [], error: load.error ?? time.error, today };
}

type WeekCell = { start: string; booked: number; capacity: number; over: number };

/** Booked, capacity and overbooking per week; a case's overbooking counts in its deadline's week (overdue: this week). */
function weekCells(plans: PoolPlan[], load: PlanningLoadRow[], today: string): WeekCell[] {
  const due = new Map(load.map((l) => [l.case_id, l.due_date]));
  const first = mondayOf(today);
  return Array.from({ length: WEEKS_AHEAD }, (_, i) => {
    const start = addDays(first, i * 7);
    const end = addDays(start, 6);
    let booked = 0, capacity = 0, over = 0;
    for (const p of plans) {
      for (let d = 0; d < 7; d++) {
        const day = addDays(start, d);
        booked += bookedOn(p, day);
        capacity += p.capacity.get(day) ?? 0;
      }
      for (const [id, m] of p.overbooked) {
        const dd = due.get(id);
        if (dd && dd <= end && (dd >= start || i === 0)) over += m;
      }
    }
    return { start, booked, capacity, over };
  });
}

function cellStyle(c: WeekCell): string {
  if (c.over > 0) return "bg-red-50 text-red-800 ring-red-200";
  if (c.capacity > 0 && c.booked >= c.capacity * 0.9) return "bg-amber-50 text-amber-900 ring-amber-200";
  return "bg-zinc-50 text-zinc-700 ring-zinc-200";
}

function Cell({ c }: { c: WeekCell }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <span title={c.over ? t("planning.overbookedItem", { hours: format.hours(c.over) }) : undefined}
      className={`inline-block min-w-16 rounded px-1.5 py-0.5 text-center text-xs tabular-nums ring-1 ring-inset ${cellStyle(c)}`}>
      {t("planning.bookedOf", { booked: format.hours(c.booked), capacity: format.hours(c.capacity) })}
    </span>
  );
}

/**
 * The load card: per week and pool, booked against effective time; below it what does not fit
 * before its deadline (red) and what has no deadline. `org` = a customer's view of its engagement.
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
  const cells = useMemo(
    () => new Map(pools.map((p) => [p, weekCells([plans!.get(p)!], load, today)])),
    [pools, plans, load, today],
  );
  const byId = new Map(load.map((l) => [l.case_id, l]));
  const over = plans ? [...plans.entries()].flatMap(([pool, p]) => [...p.overbooked].map(([id, m]) => ({ pool, id, m }))) : [];
  const undated = plans ? [...plans.values()].flatMap((p) => p.undated) : [];
  const horizon = addDays(mondayOf(today), WEEKS_AHEAD * 7 - 1);
  const short = plans
    ? [...plans.entries()].map(([pool, p]) => ({
        pool, m: [...p.short].filter(([d]) => d <= horizon).reduce((s, [, m]) => s + m, 0),
      })).filter((x) => x.m > 0)
    : [];

  return (
    <Card title={t("planning.load")} padding="none">
      <p className="px-4 pt-3 text-sm text-zinc-500">{t("planning.loadHelp")}</p>
      {error && <p className="px-4 py-2 text-sm text-red-600">{errorText(error)}</p>}
      {plans && (
        <div className="overflow-x-auto px-4 py-3">
          <table className="text-sm">
            <thead>
              <tr className="text-xs text-zinc-500">
                <th className="pr-3 text-left font-normal" />
                {pools.map((p) => <th key={p} className="px-1 text-left font-normal">{poolName(p)}</th>)}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: WEEKS_AHEAD }, (_, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap pr-3 text-xs font-medium">
                    {t("planning.weekHeading", { week: isoWeek(addDays(mondayOf(today), i * 7)) })}
                  </td>
                  {pools.map((p) => <td key={p} className="px-1 py-0.5"><Cell c={cells.get(p)![i]!} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {short.map((s) => (
        <p key={s.pool} className="px-4 pb-2 text-xs text-amber-900">
          {t("planning.short", { pool: poolName(s.pool), hours: format.hours(s.m) })}
        </p>
      ))}
      {over.length > 0 && (
        <div className="border-t border-zinc-200 px-4 py-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-red-800">{t("planning.overbooked")}</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {over.map(({ pool, id, m }) => {
              const c = byId.get(id);
              return (
                <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  {c?.title ? <Link href={`/cases/${id}`} className="hover:underline">{c.title}</Link>
                    : <span className="text-zinc-500">{t("planning.hiddenCase")}</span>}
                  <span className="text-xs text-zinc-600">
                    {pools.length > 1 && `${poolName(pool)} · `}
                    {c?.due_date && t("planning.dueOn", { date: format.date(c.due_date) })} ·{" "}
                    <span className="font-medium text-red-700">{t("planning.overbookedItem", { hours: format.hours(m) })}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {plans && (
        <p className="border-t border-zinc-200 px-4 py-2 text-xs text-zinc-500">
          {load.every((l) => !l.due_date) && <>{t("planning.nothingPlanned")} </>}
          {undated.length > 0 && t("planning.undated", {
            count: undated.length,
            hours: format.hours(undated.reduce((s, id) => s + (byId.get(id)?.remaining_minutes ?? 0), 0)),
          })}
        </p>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

/**
 * The team of an organization I administer: people × weeks. People who plan here are shown with
 * all their time; consultants with an engagement with their engagement's time; others can be
 * offered an engagement.
 */
export function TeamCard({ org, me }: { org: PlanningOrg; me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const people = usePlanningPeople(org.id);
  const engagements = useEngagements({ org: org.id });
  const [proposing, setProposing] = useState<string | null>(null);
  const first = mondayOf(todayIso());

  return (
    <Card title={t("planning.team")} meta={org.name} padding="none">
      <p className="px-4 pt-3 text-sm text-zinc-500">{t("planning.teamHelp")}</p>
      {(people.error || engagements.error) && <p className="px-4 py-2 text-sm text-red-600">{errorText(people.error ?? engagements.error)}</p>}
      <div className="overflow-x-auto px-4 py-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-zinc-500">
              <th className="pr-3 text-left font-normal" />
              {Array.from({ length: WEEKS_AHEAD }, (_, i) => (
                <th key={i} className="px-1 text-left font-normal">{t("planning.weekHeading", { week: isoWeek(addDays(first, i * 7)) })}</th>
              ))}
            </tr>
          </thead>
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
                  </td>
                  {p.is_own || active
                    ? <TeamRow user={p.user_id} org={p.is_own ? null : org.id} />
                    : (
                      <td colSpan={WEEKS_AHEAD} className="py-1.5 text-xs text-zinc-500">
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
  const { plans, load, error, today } = usePlan(user, org);
  const cells = useMemo(() => (plans ? weekCells([...plans.values()], load, today) : null), [plans, load, today]);
  if (error) return <td colSpan={WEEKS_AHEAD} className="py-1.5 text-xs text-red-600">{errorText(error)}</td>;
  return (
    <>
      {Array.from({ length: WEEKS_AHEAD }, (_, i) => (
        <td key={i} className="px-1 py-1.5">{cells ? <Cell c={cells[i]!} /> : null}</td>
      ))}
    </>
  );
}
