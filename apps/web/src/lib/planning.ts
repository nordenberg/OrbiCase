"use client";

import { useMemo } from "react";
import { planByPool, planningRange, todayIso, type PoolPlan } from "@orbicase/shared";
import { usePlanningLoad, usePlanningTime } from "@/lib/queries";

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
  const plans = useMemo(
    () => (today && time.data && load.data ? planByPool(time.data, load.data, today) : null),
    [time.data, load.data, today],
  );
  return { plans, load: load.data ?? [], error: load.error ?? time.error, today };
}

/** What each case lacks before its deadline, over all pools. */
export function missingOf(plans: Map<string, PoolPlan> | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of plans?.values() ?? []) for (const [id, m] of p.missing) out.set(id, m);
  return out;
}
