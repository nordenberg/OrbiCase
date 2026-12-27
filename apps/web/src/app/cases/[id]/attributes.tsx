"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CASE_STATUSES, hoursToMinutes, minutesToHours, PRIORITIES, statusKey, type CaseStatus } from "@orbicase/shared";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useMyPlanningOn, usePlan } from "@/lib/planning";
import { FieldInput } from "@/components/field-input";
import { PersonPicker } from "@/components/person-picker";
import { FieldsGear, FieldsSettings, useCanSetUpFields } from "@/components/project-fields";
import { Card } from "@/components/ui";
import { useCase, useCaseFields, useMe, useMoveCaseOrg, useMyCaseOrgs, usePeople, useSetCaseField, useSubcases, useUpdateCase, type CasePatch } from "@/lib/queries";
import type { Json } from "@orbicase/shared";

type CaseRow = NonNullable<ReturnType<typeof useCase>["data"]>;
type Person = { user_id: string; display_name: string | null; role: string | null; is_erased: boolean };

/**
 * The details card: the attributes, or – behind the gear, for the case's owners and the
 * organization's admin – the settings of the case's own fields (decision 2026-12-26).
 */
export function DetailsCard({ c }: { c: CaseRow }) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState(false);
  const canSetUp = useCanSetUpFields(c.id);
  const me = useMe().data ?? undefined;
  const people = ((usePeople(c.id).data ?? []) as Person[]).filter((p) => p.role && !p.is_erased);
  return (
    <Card title={setup ? t("fields.title") : t("case.details")}
      actions={canSetUp ? <FieldsGear open={setup} onToggle={() => setSetup(!setup)} /> : undefined}>
      {setup && canSetUp
        ? <FieldsSettings caseId={c.id} people={people} me={me} onDone={() => setSetup(false)} />
        : <Attributes c={c} />}
    </Card>
  );
}

/**
 * The fixed attributes (3.C): status, assignee, deadline, remaining time, priority and start
 * date (the created date by default, 0045). Each field saves on its own; the database checks permissions and fills
 * deadline and time when the case gets an assignee (0016).
 */
export function Attributes({ c }: { c: CaseRow }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const update = useUpdateCase(c.id);
  const people = ((usePeople(c.id).data ?? []) as Person[]).filter((p) => p.role && !p.is_erased);
  const save = (patch: CasePatch) => update.mutate(patch);
  const subs = useSubcases(c.id).data ?? [];

  return (
    <section className="space-y-3 text-sm">
      <Field label={t("case.status")}>
        <select
          value={c.status}
          onChange={(e) => save({ status: e.target.value as CaseStatus })}
          className={INPUT}
        >
          {CASE_STATUSES.map((s) => (
            <option key={s} value={s}>{t(statusKey(s))}</option>
          ))}
        </select>
      </Field>

      <Field label={t("case.assignee")}>
        <PersonPicker value={c.assignee_id ?? ""} onChange={(id) => save({ assignee_id: id || null })}
          candidates={people.map((p) => ({ user_id: p.user_id, name: p.display_name }))} org={c.owner_org_id} me={me}
          emptyLabel={t("case.noAssignee")} label={t("case.assignee")} />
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

      <Field label={t("case.remainingHours")}>
        <HoursInput key={c.remaining_minutes ?? "none"} minutes={c.remaining_minutes} onSave={(m) => save({ remaining_minutes: m })} />
      </Field>
      {subs.length > 0 && <TreeTotal subs={subs} />}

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

      <Field label={t("case.startDate")}>
        <input
          type="date"
          value={c.start_date ?? ""}
          max={c.due_date ?? undefined}
          onChange={(e) => save({ start_date: e.target.value || null })}
          className={INPUT}
        />
      </Field>

      <CaseOrgField c={c} me={me} isOwner={people.some((p) => p.user_id === me && p.role === "owner")} />

      <CaseFieldValues c={c} people={people} me={me ?? undefined} />

      {!c.assignee_id && <p className="text-xs text-zinc-400">{t("case.defaultsHint")}</p>}
      {update.isError && <p className="text-xs text-red-600">{errorText(update.error)}</p>}
    </section>
  );
}

const INPUT = "w-full rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";

/**
 * The organization the case belongs to (0054). An owner of a main case can move it with its whole
 * tree to any organization they belong to; a move out of a company is logged and its admins are
 * notified and may take it back within 30 days (0067). Subcases follow the main case.
 */
function CaseOrgField({ c, me, isOwner }: { c: CaseRow; me: string | null | undefined; isOwner: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const orgs = useMyCaseOrgs(me).data ?? [];
  const move = useMoveCaseOrg(c.id);
  const [target, setTarget] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const current = orgs.find((o) => o.id === c.owner_org_id);
  if (!current) return null;
  const label = (o: { org_type: string; name: string }) => (o.org_type === "personal" ? t("caseOrg.private") : o.name);
  const canMove = isOwner && !c.parent_case_id && orgs.length > 1;

  return (
    <>
      <Field label={t("caseOrg.label")}>
        {canMove ? (
          <div className="flex items-center gap-2">
            <select value={target ?? c.owner_org_id} onChange={(e) => setTarget(e.target.value === c.owner_org_id ? null : e.target.value)}
              className={INPUT}>
              {orgs.map((o) => <option key={o.id} value={o.id}>{label(o)}</option>)}
            </select>
            {target && (
              <button type="button" disabled={move.isPending} onClick={() => move.mutate({ org: target, comment }, { onSuccess: () => { setTarget(null); setComment(""); } })}
                className="shrink-0 rounded-md bg-zinc-800 px-2 py-1 text-xs font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
                {t("caseOrg.move")}
              </button>
            )}
          </div>
        ) : (
          <span>{label(current)}</span>
        )}
      </Field>
      {target && (
        <div className="-mt-2 space-y-1 pl-[7rem]">
          <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500}
            placeholder={t("caseOrg.comment")} className={INPUT} />
          <p className="text-xs text-zinc-500">{t("caseOrg.moveHelp")}</p>
        </div>
      )}
      {move.isError && <p className="-mt-2 pl-[7rem] text-xs text-red-600">{errorText(move.error)}</p>}
    </>
  );
}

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

/**
 * The project fields that apply to this case (3.C, 0042): defined on the projects above it, saved
 * one at a time. The database checks the value against the field's type.
 */
function CaseFieldValues({ c, people, me }: { c: CaseRow; people: Person[]; me: string | undefined }) {
  const errorText = useErrorText();
  const fields = useCaseFields(c.id).data ?? [];
  const set = useSetCaseField(c.id);
  if (fields.length === 0) return null;
  const values = (c.custom_fields ?? {}) as Record<string, Json>;
  const save = (key: string, value: Json | null) => set.mutate({ key, value });

  return (
    <div className="space-y-3 border-t border-zinc-200 pt-3">
      {fields.map((f) => {
        const v = values[f.key];
        const label = f.unit ? `${f.label} (${f.unit})` : f.label;
        return (
          <Field key={f.key} label={label}>
            <FieldInput field={f} value={v} onSave={(x) => save(f.key, x)} people={people} me={me} label={label} org={c.owner_org_id} />
          </Field>
        );
      })}
      {set.isError && <p className="text-xs text-red-600">{errorText(set.error)}</p>}
    </div>
  );
}

/** A main case's subcases' time left: the open subcases I see (decision 2026-12-26). */
function TreeTotal({ subs }: { subs: { status: string; remaining_minutes: number | null }[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const below = subs.filter((s) => s.status === "open" || s.status === "waiting").reduce((sum, s) => sum + (s.remaining_minutes ?? 0), 0);
  return <p className="-mt-2 pl-[7rem] text-xs text-zinc-500">{t("case.treeTotal", { hours: format.hours(below) })}</p>;
}
