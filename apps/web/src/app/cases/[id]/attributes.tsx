"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CASE_STATUSES, hoursToMinutes, minutesToHours, PRIORITIES, statusKey, type CaseStatus } from "@orbicase/shared";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useMyPlanningOn, usePlan } from "@/lib/planning";
import { CaseHelpers } from "@/components/case-helpers";
import { useCase, useCaseHelpers, useMe, usePeople, useUpdateCase, type CasePatch } from "@/lib/queries";

type CaseRow = NonNullable<ReturnType<typeof useCase>["data"]>;
type Person = { user_id: string; display_name: string | null; role: string | null; is_erased: boolean };

/**
 * The fixed attributes (3.C): status, assignee, deadline, remaining time, priority, and start
 * date under "more". Each field saves on its own; the database checks permissions and fills
 * deadline and time when the case gets an assignee (0016).
 */
export function Attributes({ c }: { c: CaseRow }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const update = useUpdateCase(c.id);
  const people = ((usePeople(c.id).data ?? []) as Person[]).filter((p) => p.role && !p.is_erased);
  const helpers = useCaseHelpers(c.id).data ?? [];
  const [more, setMore] = useState(Boolean(c.start_date));
  const save = (patch: CasePatch) => update.mutate(patch);
  const isProject = c.kind === "project";

  return (
    <section className="space-y-3 text-sm">
      <Field label={t("case.status")}>
        <select
          value={c.status}
          onChange={(e) => save({ status: e.target.value as CaseStatus })}
          className={INPUT}
        >
          {CASE_STATUSES.map((s) => (
            <option key={s} value={s}>{t(statusKey(s, c.kind))}</option>
          ))}
        </select>
      </Field>

      <Field label={t("case.assignee")}>
        <select
          value={c.assignee_id ?? ""}
          onChange={(e) => save({ assignee_id: e.target.value || null })}
          className={INPUT}
        >
          <option value="">{t("case.noAssignee")}</option>
          {people.map((p) => (
            <option key={p.user_id} value={p.user_id}>
              {p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown"))}
            </option>
          ))}
        </select>
      </Field>

      <Field label={t("case.dueDate")}>
        <input
          type="date"
          value={c.due_date ?? ""}
          onChange={(e) => save({ due_date: e.target.value || null })}
          className={INPUT}
        />
      </Field>
      {me && c.assignee_id === me && <DeadlineMargin caseId={c.id} me={me} />}

      {!isProject && (
        <Field label={t("case.remainingHours")}>
          <HoursInput key={c.remaining_minutes ?? "none"} minutes={c.remaining_minutes} onSave={(m) => save({ remaining_minutes: m })} />
        </Field>
      )}
      {!isProject && (
        <CaseHelpers caseId={c.id} remaining={c.remaining_minutes} assigneeId={c.assignee_id} helpers={helpers}
          candidates={people.map((p) => ({ user_id: p.user_id, name: p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown")) }))} />
      )}

      <Field label={t("case.priority")}>
        <select
          value={c.priority ?? ""}
          onChange={(e) => save({ priority: e.target.value ? Number(e.target.value) : null })}
          className={INPUT}
        >
          <option value="">{t("case.priorityNone")}</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>{t(`case.priorityLevel.p${p}`)}</option>
          ))}
        </select>
      </Field>

      {more ? (
        <Field label={t("case.startDate")}>
          <input
            type="date"
            value={c.start_date ?? ""}
            max={c.due_date ?? undefined}
            onChange={(e) => save({ start_date: e.target.value || null })}
            className={INPUT}
          />
        </Field>
      ) : (
        <button onClick={() => setMore(true)} className="text-xs text-zinc-500 hover:text-zinc-900">
          {t("case.more")}
        </button>
      )}

      {!c.assignee_id && !isProject && <p className="text-xs text-zinc-400">{t("case.defaultsHint")}</p>}
      {update.isError && <p className="text-xs text-red-600">{errorText(update.error)}</p>}
    </section>
  );
}

const INPUT = "w-full rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[6.5rem_1fr] items-center gap-2">
      <span className="text-xs text-zinc-500">{label}</span>
      {children}
    </label>
  );
}

/** Hours with half hours; saved when leaving the field or pressing Enter. */
function HoursInput({ minutes, onSave }: { minutes: number | null; onSave: (m: number | null) => void }) {
  const [value, setValue] = useState(minutesToHours(minutes));
  const parsed = hoursToMinutes(value);
  function commit() {
    if (parsed === undefined) return setValue(minutesToHours(minutes));
    if (parsed !== minutes) onSave(parsed);
  }
  return (
    <input
      inputMode="decimal"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      aria-invalid={parsed === undefined}
      className={`${INPUT} ${parsed === undefined ? "border-red-400" : ""}`}
    />
  );
}

/**
 * Under the deadline, for my own case: the margin up to its deadline – the time from today up to
 * it minus everything due by then (3.H.3). Green with time to spare, red when it does not fit.
 * Only with planning in my own organization; nothing for cases without deadline or time left.
 */
function DeadlineMargin({ caseId, me }: { caseId: string; me: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const { plans } = usePlan(me, null, useMyPlanningOn(me));
  const row = [...(plans?.values() ?? [])].flatMap((p) => p.margins).find((r) => r.cases.includes(caseId));
  if (!row) return null;
  return (
    <p className={`-mt-2 pl-[7rem] text-xs ${row.margin < 0 ? "text-red-700" : "text-emerald-700"}`} title={t("planning.loadHelp")}>
      {row.margin >= 0
        ? t("planning.caseSpare", { hours: format.hoursDown(row.margin) })
        : t("planning.caseShort", { hours: format.hoursUp(-row.margin) })}
    </p>
  );
}
