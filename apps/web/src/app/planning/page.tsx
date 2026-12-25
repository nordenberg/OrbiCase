"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  addDays, DEFAULT_DAY_MINUTES, groupRanges, hoursField, isoWeek, MAX_CYCLE_WEEKS, mondayOf, OFF_KINDS, parseHours,
  todayIso, type OffKind,
} from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { BarButton, Card, PAGE } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  useAvailability, useDaysOff, useMe, useMyPlanningOrgs, useOrgDaysOff, usePlanningChange, useWorkCycle,
  type AvailabilityDay, type PlanningOrg,
} from "@/lib/queries";

const INPUT = "rounded-md border border-zinc-300 px-2 py-1 text-sm";
const WEEKS_AHEAD = 6;

/**
 * Resource planning, part 1 (3.H.1, decision 2026-12-25): my available time – a repeating cycle,
 * holidays and days off of my home organization, my own days off. Paid plans or a trial.
 */
export default function PlanningPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const me = useMe().data;
  const orgs = useMyPlanningOrgs(me);
  const change = usePlanningChange();
  const home = orgs.data?.find((o) => o.is_home);
  const withPlanning = orgs.data?.filter((o) => o.has_planning) ?? [];

  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-xl font-semibold">{t("planning.title")}</h1>
          {home && !isPaid(home) && home.trial_ends_at && (
            <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-medium text-sky-800">
              {t("planning.trialUntil", { date: format.date(home.trial_ends_at) })}
            </span>
          )}
        </div>
        {orgs.isPending && <p className="mt-4 text-sm text-zinc-500">{t("common.loading")}</p>}
        {orgs.isError && <p className="mt-4 text-sm text-red-600">{errorText(orgs.error)}</p>}

        {orgs.isSuccess && !home && (
          <Card className="mt-4">
            <p className="text-sm font-medium">{t("planning.notIncluded")}</p>
            <p className="mt-1 text-sm text-zinc-500">{t("planning.notIncludedHelp")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {orgs.data.filter((o) => o.can_start_trial).map((o) => (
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
            {!orgs.data.some((o) => o.can_start_trial) && <p className="mt-2 text-sm text-zinc-500">{t("planning.askAdmin")}</p>}
            {change.isError && <p className="mt-2 text-sm text-red-600">{errorText(change.error)}</p>}
          </Card>
        )}

        {home && me && (
          <>
            {withPlanning.length > 1 && (
              <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-600">
                {t("planning.homeOrg")}
                <select value={home.id} onChange={(e) => change.mutate({ op: "home", org: e.target.value })} className={INPUT}>
                  {withPlanning.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </label>
            )}
            <div className="mt-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
              <div className="min-w-0 space-y-4">
                <Schedule me={me} />
                <MyDaysOff me={me} />
                {home.is_admin && home.org_type === "business" && <OrgDays org={home} />}
              </div>
              <WeeksAhead me={me} />
            </div>
          </>
        )}
      </main>
    </>
  );
}

const isPaid = (o: PlanningOrg) => ["personal_plus", "growth", "scale", "enterprise"].includes(o.plan_tier);

// ---------------------------------------------------------------------------

function Schedule({ me }: { me: string }) {
  const { t } = useTranslation();
  const q = useWorkCycle(me);
  if (!q.data) return <Card title={t("planning.schedule")} />;
  // Remount when the saved schedule changes, so the form starts from it.
  return <ScheduleForm key={JSON.stringify(q.data)} me={me} saved={q.data} />;
}

function ScheduleForm({ me, saved }: { me: string; saved: NonNullable<ReturnType<typeof useWorkCycle>["data"]> }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const initialWeeks = saved.cycle?.weeks ?? 1;
  const [weeks, setWeeks] = useState(initialWeeks);
  const [week1, setWeek1] = useState(saved.cycle?.week1_start ?? mondayOf(todayIso()));
  const [cells, setCells] = useState<string[][]>(() =>
    Array.from({ length: MAX_CYCLE_WEEKS }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => {
        const row = saved.days.find((x) => x.week_no === w + 1 && x.weekday === d + 1);
        const minutes = row ? row.minutes : saved.cycle ? (w < initialWeeks ? 0 : DEFAULT_DAY_MINUTES[d]!) : DEFAULT_DAY_MINUTES[d]!;
        return hoursField(minutes, format.decimal);
      })),
  );
  const parsed = cells.slice(0, weeks).map((row) => row.map(parseHours));
  const invalid = parsed.some((row) => row.some((m) => m === null));
  const weekdays = Array.from({ length: 7 }, (_, d) => format.weekday(addDays("2026-01-05", d))); // a Monday

  function save(e: FormEvent) {
    e.preventDefault();
    if (invalid) return;
    change.mutate({ op: "cycle", user: me, weeks, week1Start: mondayOf(week1), minutes: parsed.flat() as number[] });
  }

  return (
    <Card title={t("planning.schedule")}>
      <p className="text-sm text-zinc-500">{t("planning.scheduleHelp")}</p>
      <form onSubmit={save} className="mt-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            {t("planning.cycleWeeks")}
            <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className={INPUT}>
              {Array.from({ length: MAX_CYCLE_WEEKS }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{t("planning.weeksOption", { count: n })}</option>
              ))}
            </select>
          </label>
          {weeks > 1 && (
            <label className="flex items-center gap-2">
              {t("planning.week1Starts")}
              <input type="date" value={week1} onChange={(e) => e.target.value && setWeek1(mondayOf(e.target.value))} className={INPUT} />
            </label>
          )}
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="text-xs text-zinc-500">
                <th className="pr-3 text-left font-normal" />
                {weekdays.map((d) => <th key={d} className="px-1 text-center font-normal">{d}</th>)}
                <th className="pl-3 text-right font-normal">{t("planning.available")}</th>
              </tr>
            </thead>
            <tbody>
              {cells.slice(0, weeks).map((row, w) => (
                <tr key={w}>
                  <td className="whitespace-nowrap pr-3 text-xs text-zinc-500">{weeks > 1 ? t("planning.weekN", { n: w + 1 }) : ""}</td>
                  {row.map((v, d) => (
                    <td key={d} className="px-1 py-0.5">
                      <input
                        value={v}
                        inputMode="decimal"
                        aria-label={`${t("planning.weekN", { n: w + 1 })} ${weekdays[d]}`}
                        onChange={(e) => setCells((c) => c.map((r, i) => (i === w ? r.map((x, j) => (j === d ? e.target.value : x)) : r)))}
                        className={`w-12 rounded border px-1 py-0.5 text-right ${parseHours(v) === null ? "border-red-400 bg-red-50" : "border-zinc-300"}`}
                      />
                    </td>
                  ))}
                  <td className="pl-3 text-right tabular-nums text-zinc-600">
                    {format.hours((parsed[w] ?? []).reduce<number>((s, m) => s + (m ?? 0), 0))} h
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {invalid && <p className="mt-2 text-sm text-red-600">{t("planning.invalidHours")}</p>}
        <div className="mt-3 flex items-center gap-3">
          <button type="submit" disabled={invalid || change.isPending} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 disabled:opacity-50">
            {t("planning.save")}
          </button>
          {change.isSuccess && <span className="text-sm text-emerald-700">{t("planning.saved")}</span>}
          {change.isError && <span className="text-sm text-red-600">{errorText(change.error)}</span>}
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function MyDaysOff({ me }: { me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const today = todayIso();
  const days = useDaysOff(me, today);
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
    change.mutate({ op: "daysOff", user: me, from, to: end, minutes: leftMinutes, kind, note },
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
            <button onClick={() => change.mutate({ op: "removeDaysOff", user: me, from: r.from, to: r.to })}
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

function WeeksAhead({ me }: { me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const start = mondayOf(todayIso());
  const end = addDays(start, WEEKS_AHEAD * 7 - 1);
  const q = useAvailability(me, start, end);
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
                <span className="font-medium">{t("planning.weekHeading", { week: isoWeek(days[0]!.day) })}</span>
                <span className="tabular-nums text-zinc-600">
                  {t("planning.available")} {format.hours(available)} h · <span className="font-medium text-zinc-900">{t("planning.effective")} {format.hours(effective)} h</span>
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-7 gap-1 text-center text-xs">
                {days.map((d) => (
                  <div
                    key={d.day}
                    title={dayReason(t, d)}
                    className={`rounded px-0.5 py-1 ${d.reason ? "bg-amber-50 text-amber-900" : d.minutes === 0 ? "text-zinc-400" : "bg-zinc-50"}`}
                  >
                    <div>{format.weekday(d.day)}</div>
                    <div className="tabular-nums">{d.minutes ? format.hours(d.minutes) : "–"}</div>
                  </div>
                ))}
              </div>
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

function dayReason(t: ReturnType<typeof useTranslation>["t"], d: AvailabilityDay): string {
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
