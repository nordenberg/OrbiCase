"use client";

import Link from "next/link";
import type { TFunction } from "i18next";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  addDays, DEFAULT_DAY_MINUTES, FREE_POOL, groupRanges, hoursField, isoWeek, mondayOf, OFF_KINDS, parseHours, todayIso, type OffKind,
} from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { CycleGrid, cycleMinutes, cycleValue, INPUT, type CycleValue } from "@/components/planning/cycle-grid";
import { EngagementsCard } from "@/components/planning/engagements";
import { LoadCard, WEEKS_AHEAD } from "@/components/planning/load";
import { customerName, LendingCard } from "@/components/planning/lending";
import { BarButton, Card, PAGE } from "@/components/ui";
import { FocusFactorField } from "@/components/focus-factor";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  useAvailability, useDaysOff, useEngagements, useMe, useMyPlanningOrgs, useOrgDaysOff, usePlanningChange, usePlanningEnabled,
  useEngagementCustomers, usePlanningPeople, useSavePlanningEnabled, useWorkCycle, type AvailabilityDay, type PlanningOrg,
} from "@/lib/queries";

/**
 * Resource planning (3.H): my time – a repeating cycle, my own organization's holidays and days,
 * my days off – engagements with customers, and my load placed as late as possible. Admins plan
 * their organization's people (?user=) and see consultants' engagement time (?user=&org=).
 * Paid plans or a trial; checked in the database.
 */
export default function PlanningPage() {
  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <Suspense fallback={null}>
          <Planning />
        </Suspense>
      </main>
    </>
  );
}

function Planning() {
  const params = useSearchParams();
  const me = useMe().data;
  const orgs = useMyPlanningOrgs(me);
  const user = params.get("user");
  const org = params.get("org");
  if (!me || !orgs.data) return <Status q={orgs} />;
  if (user && user !== me) {
    return org ? <CustomerView user={user} org={orgs.data.find((o) => o.id === org)} /> : <MemberView user={user} orgs={orgs.data} />;
  }
  return <MyPlanning me={me} orgs={orgs.data} />;
}

function Status({ q }: { q: { isPending: boolean; error: { message?: string } | null } }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  if (q.error) return <p className="text-sm text-red-600">{errorText(q.error)}</p>;
  return <p className="text-sm text-zinc-500">{t("common.loading")}</p>;
}

const isPaid = (o: PlanningOrg) => ["personal_plus", "growth", "scale", "enterprise"].includes(o.plan_tier);

/** Pool names: the free time, or the customer of an engagement. */
/** A pool's name: the customer (starred outside the system), or – the rest of the time – the own organization. */
function usePoolName(user: string, ownName?: string) {
  const { t } = useTranslation();
  const engagements = useEngagements({ user });
  // A customer outside the system gets a star, as in the engagements card.
  const customers = useEngagementCustomers(user).data;
  return useCallback(
    (pool: string) => {
      if (pool === FREE_POOL) return ownName || t("planning.freeTime");
      const name = engagements.data?.find((e) => e.org_id === pool)?.org_name;
      return name ? customerName(name, Boolean(customers?.find((c) => c.id === pool)?.managed)) : "…";
    },
    [engagements.data, customers, t, ownName],
  );
}

function MyPlanning({ me, orgs }: { me: string; orgs: PlanningOrg[] }) {
  const { t } = useTranslation();
  const enabled = usePlanningEnabled(me);
  const turnOn = useSavePlanningEnabled(me);
  if (enabled.data === false) {
    return (
      <Card className="mt-2">
        <p className="text-sm font-medium">{t("planning.turnedOff")}</p>
        <p className="mt-1 text-sm text-zinc-500">{t("settings.planningHelp")}</p>
        <button onClick={() => turnOn.mutate(true)} disabled={turnOn.isPending}
          className="mt-3 rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 disabled:opacity-50">
          {t("planning.turnOn")}
        </button>
      </Card>
    );
  }
  return <MyPlanningOn me={me} orgs={orgs} />;
}

function MyPlanningOn({ me, orgs }: { me: string; orgs: PlanningOrg[] }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const own = orgs.find((o) => o.is_home);
  const included = Boolean(own?.has_planning);
  // Customers an engagement can be with: those I belong to, and those my own organization manages (0056).
  const customers = useEngagementCustomers(me).data ?? [];
  const teams = orgs.filter((o) => o.is_admin && o.has_planning && o.org_type === "business");
  // Team planning opens on my own (home) organization when I am its admin.
  const team = teams.find((o) => o.is_home) ?? teams[0];
  const poolName = usePoolName(me, own ? (own.org_type === "personal" ? t("caseOrg.private") : own.name) : undefined);

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <span className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">{t("planning.title")}</h1>
          {team && (
            <Link href={`/planning/team?org=${team.id}`}
              className="rounded-md border border-zinc-300 bg-white px-3 py-1 text-sm font-medium text-zinc-800 shadow-sm hover:bg-zinc-50">
              {t("planning.openTeamButton")}
            </Link>
          )}
        </span>
        {own && included && !isPaid(own) && own.trial_ends_at && (
          <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-medium text-sky-800">
            {t("planning.trialUntil", { date: format.date(own.trial_ends_at) })}
          </span>
        )}
      </div>
      {orgs.length > 1 && own && (
        <div className="mt-3 text-sm text-zinc-600">
          <p>
            {t("planning.ownOrg")}: <span className="font-medium text-zinc-800">{own.org_type === "personal" ? t("common.you") : own.name}</span>
          </p>
          <p className="mt-1 max-w-3xl text-xs text-zinc-500">{t("planning.ownOrgHelp")}</p>
        </div>
      )}

      {!included && (
        <Card className="mt-4">
          <p className="text-sm font-medium">{t("planning.notIncluded")}</p>
          <p className="mt-1 text-sm text-zinc-500">{t("planning.notIncludedHelp")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {orgs.filter((o) => o.can_start_trial).map((o) => (
              <button
                key={o.id}
                disabled={change.isPending}
                onClick={() => change.mutate({ op: "trial", org: o.id })}
                className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 disabled:opacity-50"
              >
                {t("planning.tryFor", { org: o.org_type === "personal" ? t("common.you") : o.name })}
              </button>
            ))}
          </div>
          {!orgs.some((o) => o.can_start_trial) && <p className="mt-2 text-sm text-zinc-500">{t("planning.askAdmin")}</p>}
          {change.isError && <p className="mt-2 text-sm text-red-600">{errorText(change.error)}</p>}
        </Card>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="min-w-0 space-y-4">
          {included && <LoadCard user={me} poolName={poolName} />}
          {included && <Schedule user={me} />}
          {/* My own engagements (the team's are in the team planning): only for myself. */}
          {(included || customers.length > 0) && <LendingCard me={me} orgs={orgs} myself />}
          {included && <MyDaysOff user={me} />}
          {own && included && own.is_admin && own.org_type === "business" && <OrgDays org={own} />}
        </div>
        {included && <WeeksAhead user={me} />}
      </div>
    </>
  );
}

/** An admin of the person's own organization plans the whole: schedule, days off, engagements, load. */
function MemberView({ user, orgs }: { user: string; orgs: PlanningOrg[] }) {
  const { t } = useTranslation();
  const own = orgs.find((o) => o.is_admin && o.has_planning && o.org_type === "business");
  const people = usePlanningPeople(own?.id);
  const name = people.data?.find((p) => p.user_id === user)?.display_name ?? "";
  const poolName = usePoolName(user, own?.name);
  const me = useMe().data;
  return (
    <>
      <BackLink />
      <h1 className="mt-1 text-xl font-semibold">{t("planning.planFor", { name })}</h1>
      <div className="mt-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="min-w-0 space-y-4">
          <LoadCard user={user} poolName={poolName} />
          {me && <LendingCard me={me} orgs={orgs} fixedUser={user} defaultLender={own?.id} />}
          <Schedule user={user} />
          <MyDaysOff user={user} />
        </div>
        <WeeksAhead user={user} />
      </div>
    </>
  );
}

/** A customer's admin: the consultant's time in the engagement with us, and our cases in it. Nothing else. */
function CustomerView({ user, org }: { user: string; org: PlanningOrg | undefined }) {
  const { t } = useTranslation();
  const engagements = useEngagements({ user, org: org?.id }, Boolean(org));
  const name = engagements.data?.[0]?.user_name ?? "";
  const poolName = useCallback((pool: string) => (pool === org?.id ? org.name : t("planning.freeTime")), [org, t]);
  if (!org) return <BackLink />;
  return (
    <>
      <BackLink />
      <h1 className="mt-1 text-xl font-semibold">{t("planning.planForAt", { name, org: org.name })}</h1>
      <div className="mt-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
        <LoadCard user={user} org={org.id} poolName={poolName} />
        <EngagementsCard user={user} org={org.id} />
      </div>
    </>
  );
}

function BackLink() {
  const { t } = useTranslation();
  return <Link href="/planning" className="text-sm text-zinc-500 hover:underline">← {t("planning.back")}</Link>;
}

// ---------------------------------------------------------------------------

function Schedule({ user }: { user: string }) {
  const { t } = useTranslation();
  const q = useWorkCycle(user);
  if (!q.data) return <Card title={t("planning.schedule")} />;
  // Remount when the saved schedule changes, so the form starts from it.
  return <ScheduleForm key={JSON.stringify(q.data)} user={user} saved={q.data} />;
}

function ScheduleForm({ user, saved }: { user: string; saved: NonNullable<ReturnType<typeof useWorkCycle>["data"]> }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const [cycle, setCycle] = useState<CycleValue>(() => {
    const weeks = saved.cycle?.weeks ?? 1;
    return cycleValue(weeks, saved.cycle?.week1_start ?? mondayOf(todayIso()), (w, d) => {
      const row = saved.days.find((x) => x.week_no === w + 1 && x.weekday === d + 1);
      return row ? row.minutes : saved.cycle && w < weeks ? 0 : DEFAULT_DAY_MINUTES[d]!;
    }, format.decimal);
  });
  const minutes = cycleMinutes(cycle);

  function save(e: FormEvent) {
    e.preventDefault();
    if (!minutes) return;
    change.mutate({ op: "cycle", user, weeks: cycle.weeks, week1Start: mondayOf(cycle.week1), minutes });
  }

  const me = useMe().data;
  return (
    <Card title={t("planning.schedule")}>
      <p className="text-sm text-zinc-500">{t("planning.scheduleHelp")}</p>
      <form onSubmit={save} className="mt-3">
        <CycleGrid value={cycle} onChange={setCycle} />
        {!minutes && <p className="mt-2 text-sm text-red-600">{t("planning.invalidHours")}</p>}
        <div className="mt-3 flex items-center gap-3">
          <button type="submit" disabled={!minutes || change.isPending} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 disabled:opacity-50">
            {t("planning.save")}
          </button>
          {change.isSuccess && <span className="text-sm text-emerald-700">{t("planning.saved")}</span>}
          {change.isError && <span className="text-sm text-red-600">{errorText(change.error)}</span>}
        </div>
      </form>
      {/* The focus factor belongs with the schedule (decision 2026-12-28); only the person sets their own. */}
      {user === me && <div className="mt-4 border-t border-zinc-100"><FocusFactorField me={me} /></div>}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function MyDaysOff({ user }: { user: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const today = todayIso();
  const days = useDaysOff(user, today);
  const change = usePlanningChange();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [kind, setKind] = useState<OffKind>("vacation");
  const [left, setLeft] = useState("0");
  const [note, setNote] = useState("");
  const leftMinutes = parseHours(left);

  const ranges = useMemo(
    () => groupRanges(days.data ?? [], (a, b) => a.kind === b.kind && a.minutes === b.minutes && a.note === b.note),
    [days.data],
  );

  function add(e: FormEvent) {
    e.preventDefault();
    if (leftMinutes === null || !from) return;
    const end = to && to >= from ? to : from;
    change.mutate({ op: "daysOff", user, from, to: end, minutes: leftMinutes, kind, note },
      { onSuccess: () => setNote("") });
  }

  return (
    <Card title={t("planning.daysOff")}>
      <p className="text-sm text-zinc-500">{t("planning.daysOffHelp")}</p>
      <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2 text-sm">
        <Field label={t("planning.from")}>
          <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} className={INPUT} />
        </Field>
        <Field label={t("planning.to")}>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("planning.kind")}>
          <select value={kind} onChange={(e) => setKind(e.target.value as OffKind)} className={INPUT}>
            {OFF_KINDS.map((k) => <option key={k} value={k}>{t(`offKinds.${k}`)}</option>)}
          </select>
        </Field>
        <Field label={t("planning.hoursLeft")}>
          <input value={left} onChange={(e) => setLeft(e.target.value)} inputMode="decimal"
            className={`w-16 text-right ${INPUT} ${leftMinutes === null ? "border-red-400 bg-red-50" : ""}`} />
        </Field>
        <Field label={t("planning.note")}>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={`w-40 ${INPUT}`} />
        </Field>
        <BarButton type="submit" disabled={leftMinutes === null || change.isPending}>{t("planning.add")}</BarButton>
      </form>
      {change.isError && <p className="mt-2 text-sm text-red-600">{errorText(change.error)}</p>}
      <ul className="mt-3 divide-y divide-zinc-200 text-sm">
        {ranges.length === 0 && <li className="py-2 text-zinc-500">{t("planning.noDaysOff")}</li>}
        {ranges.map((r) => (
          <li key={r.from} className="flex items-center justify-between gap-3 py-1.5">
            <span>
              <span className="tabular-nums">{r.from === r.to ? format.date(r.from) : `${format.date(r.from)} – ${format.date(r.to)}`}</span>
              <span className="ml-2 text-zinc-600">{t(`offKinds.${r.first.kind as OffKind}`)}</span>
              <span className="ml-2 text-xs text-zinc-500">
                {r.first.minutes === 0 ? t("planning.wholeDay") : t("planning.hoursLeftValue", { hours: `${format.hours(r.first.minutes)} h` })}
              </span>
              {r.first.note && <span className="ml-2 text-xs text-zinc-500">· {r.first.note}</span>}
            </span>
            <button onClick={() => change.mutate({ op: "removeDaysOff", user, from: r.from, to: r.to })}
              className="text-xs text-zinc-500 hover:text-red-700">{t("planning.remove")}</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function OrgDays({ org }: { org: PlanningOrg }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const today = todayIso();
  const days = useOrgDaysOff(org.id, today);
  const change = usePlanningChange();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [mode, setMode] = useState<"closed" | "shorter" | "open">("closed");
  const [hours, setHours] = useState("4");
  const [label, setLabel] = useState("");
  const shorter = parseHours(hours);
  const minutes = mode === "closed" ? 0 : mode === "open" ? 1440 : shorter;

  const ranges = useMemo(
    () => groupRanges(days.data ?? [], (a, b) => a.minutes === b.minutes && a.label === b.label),
    [days.data],
  );

  function add(e: FormEvent) {
    e.preventDefault();
    if (minutes === null || !from) return;
    change.mutate({ op: "orgDaysOff", org: org.id, from, to: to && to >= from ? to : from, minutes, label },
      { onSuccess: () => setLabel("") });
  }
  const describe = (m: number) => (m === 0 ? t("planning.orgClosed") : m >= 1440 ? t("planning.orgOpen") : `${t("planning.orgShorter")} · ${format.hours(m)} h`);

  return (
    <Card title={t("planning.orgDays")} meta={org.name}>
      <p className="text-sm text-zinc-500">{t("planning.orgDaysHelp", { org: org.name })}</p>
      <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2 text-sm">
        <Field label={t("planning.from")}>
          <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} className={INPUT} />
        </Field>
        <Field label={t("planning.to")}>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("planning.orgMode")}>
          <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className={INPUT}>
            <option value="closed">{t("planning.orgClosed")}</option>
            <option value="shorter">{t("planning.orgShorter")}</option>
            <option value="open">{t("planning.orgOpen")}</option>
          </select>
        </Field>
        {mode === "shorter" && (
          <Field label={t("planning.hoursLeft")}>
            <input value={hours} onChange={(e) => setHours(e.target.value)} inputMode="decimal"
              className={`w-16 text-right ${INPUT} ${shorter === null ? "border-red-400 bg-red-50" : ""}`} />
          </Field>
        )}
        <Field label={t("planning.label")}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} className={`w-40 ${INPUT}`} />
        </Field>
        <BarButton type="submit" disabled={minutes === null || change.isPending}>{t("planning.add")}</BarButton>
      </form>
      {change.isError && <p className="mt-2 text-sm text-red-600">{errorText(change.error)}</p>}
      <ul className="mt-3 divide-y divide-zinc-200 text-sm">
        {ranges.length === 0 && <li className="py-2 text-zinc-500">{t("planning.noOrgDays")}</li>}
        {ranges.map((r) => (
          <li key={r.from} className="flex items-center justify-between gap-3 py-1.5">
            <span>
              <span className="tabular-nums">{r.from === r.to ? format.date(r.from) : `${format.date(r.from)} – ${format.date(r.to)}`}</span>
              <span className="ml-2 text-zinc-600">{describe(r.first.minutes)}</span>
              {r.first.label && <span className="ml-2 text-xs text-zinc-500">· {r.first.label}</span>}
            </span>
            <button onClick={() => change.mutate({ op: "removeOrgDaysOff", org: org.id, from: r.from, to: r.to })}
              className="text-xs text-zinc-500 hover:text-red-700">{t("planning.remove")}</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function WeeksAhead({ user }: { user: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const start = mondayOf(todayIso());
  const end = addDays(start, WEEKS_AHEAD * 7 - 1);
  const q = useAvailability(user, start, end);
  const weeks = useMemo(() => {
    const out: AvailabilityDay[][] = [];
    for (const d of q.data ?? []) {
      const i = Math.floor((Date.parse(d.day) - Date.parse(start)) / (7 * 86_400_000));
      (out[i] ??= []).push(d);
    }
    return out;
  }, [q.data, start]);
  const sample = q.data?.find((d) => d.minutes > 0);
  const factor = sample ? Math.round((sample.effective / sample.minutes) * 100) : 70;
  const [open, setOpen] = useState<string | null>(null);
  const today = todayIso();

  return (
    <Card title={t("planning.weeksAhead")} padding="none">
      {q.isError && <p className="px-4 py-3 text-sm text-red-600">{errorText(q.error)}</p>}
      <ul className="divide-y divide-zinc-200">
        {weeks.map((days) => {
          const available = days.reduce((s, d) => s + d.minutes, 0);
          const effective = days.reduce((s, d) => s + d.effective, 0);
          return (
            <li key={days[0]!.day} className="px-4 py-2.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{t("planning.weekRange", { week: isoWeek(days[0]!.day), from: format.date(days[0]!.day), to: format.date(days[days.length - 1]!.day) })}</span>
                <span className="tabular-nums text-zinc-600">
                  {t("planning.available")} {format.hours(available)} h · <span className="font-medium text-zinc-900">{t("planning.effective")} {format.hours(effective)} h</span>
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-7 gap-1 text-center text-xs">
                {days.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    title={[d.day === today ? t("dateField.today") : "", dayReason(t, d) || t("planning.adjustHint")].filter(Boolean).join(" – ")}
                    aria-current={d.day === today ? "date" : undefined}
                    onClick={() => setOpen(open === d.day ? null : d.day)}
                    className={`rounded px-0.5 py-1 hover:ring-1 hover:ring-zinc-400 ${open === d.day ? "ring-2 ring-zinc-900" : d.day === today ? "ring-2 ring-blue-500" : ""} ${d.day < today ? "opacity-40" : ""} ${
                      d.reason === "adjusted" ? "bg-sky-100 font-medium text-sky-900"
                        : d.reason ? "bg-amber-50 text-amber-900" : d.minutes === 0 ? "text-zinc-400" : "bg-zinc-50"}`}
                  >
                    <div>{format.weekday(d.day)} {Number(d.day.slice(8))}</div>
                    <div className="tabular-nums">{d.minutes ? format.hours(d.minutes) : "–"}</div>
                    {/* Today stands out: a blue frame and the word (decision 2026-12-28); passed days are faded. */}
                    {d.day === today && <div className="text-[10px] font-semibold uppercase leading-tight text-blue-700">{t("dateField.today")}</div>}
                  </button>
                ))}
              </div>
              {open && days.some((d) => d.day === open) && (
                <AdjustDay key={open} user={user} day={days.find((d) => d.day === open)!} onDone={() => setOpen(null)} />
              )}
              {days.some((d) => d.reason) && (
                <p className="mt-1 text-xs text-zinc-500">
                  {days.filter((d) => d.reason).map((d) => `${format.weekday(d.day)} ${dayReason(t, d)}`).join(" · ")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="border-t border-zinc-200 px-4 py-2 text-xs text-zinc-500">{t("planning.effectiveHelp", { factor })}</p>
    </Card>
  );
}

/** Set one day's hours exactly – working late or leaving early; wins over schedule, holidays and days off. */
function AdjustDay({ user, day, onDone }: { user: string; day: AvailabilityDay; onDone: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const [value, setValue] = useState(hoursField(day.minutes, format.decimal));
  const minutes = parseHours(value);
  const adjusted = day.reason === "adjusted";

  function save(e: FormEvent) {
    e.preventDefault();
    if (minutes === null) return;
    change.mutate({ op: "adjustDay", user, day: day.day, minutes }, { onSuccess: onDone });
  }

  return (
    <form onSubmit={save} className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-sm">
      <span className="font-medium">{format.weekday(day.day)} {format.date(day.day)}</span>
      <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" autoFocus aria-label={t("planning.adjustHours")}
        className={`w-16 text-right ${INPUT} ${minutes === null ? "border-red-400 bg-red-50" : ""}`} />
      <span className="text-xs text-zinc-500">h</span>
      <BarButton type="submit" disabled={minutes === null || change.isPending}>{t("planning.adjustSave")}</BarButton>
      {adjusted && (
        <BarButton disabled={change.isPending} onClick={() => change.mutate({ op: "removeAdjustment", user, day: day.day }, { onSuccess: onDone })}>
          {t("planning.adjustRemove", { hours: format.hours(day.scheduled) })}
        </BarButton>
      )}
      <button type="button" onClick={onDone} className="text-xs text-zinc-500 hover:text-zinc-900">{t("planning.cancel")}</button>
      <span className="w-full text-xs text-zinc-500">{t("planning.adjustHelp")}</span>
      {change.isError && <span className="text-xs text-red-600">{errorText(change.error)}</span>}
    </form>
  );
}

function dayReason(t: TFunction, d: AvailabilityDay): string {
  if (d.reason === "adjusted") return t("planning.adjusted");
  if (d.reason === "holiday" && d.holiday_code) return String(t(`holidays.${d.holiday_code}` as "holidays.christmas"));
  if (d.reason === "org") return d.org_label ?? t("planning.orgClosed");
  if (d.reason === "off") return [t(`offKinds.${(d.off_kind ?? "other") as OffKind}`), d.off_note].filter(Boolean).join(", ");
  return "";
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-xs text-zinc-500">{label}</span>
      {children}
    </label>
  );
}
