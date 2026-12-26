"use client";

import { useDeferredValue, useMemo } from "react";
import { planByPool, planningRange, todayIso, type PoolPlan } from "@orbicase/shared";
import { useMyPlanningOrgs, usePlanningEnabled, usePlanningLoad, usePlanningTime } from "@/lib/queries";

/** Weeks the planning always covers, also with no deadlines further ahead. */
export const WEEKS_AHEAD = 6;

/**
 * A person's plan per pool (free time, engagements): margins per deadline, what each case lacks,
 * free time. org = a customer's view of its engagement. The same everywhere it is shown.
 */
export function usePlan(user: string | null | undefined, org: string | null = null, enabled = true) {
  // Today only when the plan is fetched: a prerendered page must not read the clock.
  const today = enabled && user ? todayIso() : "";
  const load = usePlanningLoad(user, org, Boolean(today));
  const range = today ? planningRange(today, load.data ?? [], WEEKS_AHEAD) : { from: "", to: "" };
  const time = usePlanningTime(user, range.from, range.to, org, Boolean(today) && load.isSuccess);
  // Calculated at low priority: the page (the cases) renders first, the plan follows (planning is secondary).
  const timeData = useDeferredValue(time.data);
  const loadData = useDeferredValue(load.data);
  const plans = useMemo(
    () => (today && timeData && loadData ? planByPool(timeData, loadData, today) : null),
    [timeData, loadData, today],
  );
  return { plans, load: load.data ?? [], error: load.error ?? time.error, today };
}

/** Does my own planning show? Included in my own organization's plan, and turned on by me. */
export function useMyPlanningOn(me: string | null | undefined): boolean {
  const orgs = useMyPlanningOrgs(me);
  const enabled = usePlanningEnabled(me);
  return Boolean(orgs.data?.find((o) => o.is_home)?.has_planning) && enabled.data === true;
}

/** What is short by each case's deadline, over all pools. */
export function missingOf(plans: Map<string, PoolPlan> | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of plans?.values() ?? []) for (const [id, m] of p.missing) out.set(id, m);
  return out;
}
