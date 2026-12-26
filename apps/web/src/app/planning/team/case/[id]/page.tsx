"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { hoursToMinutes, minutesToHours, PRIORITIES } from "@orbicase/shared";
import { CaseHelpers } from "@/components/case-helpers";
import { FieldsGear, FieldsSettings, useCanSetUpFields } from "@/components/project-fields";
import { AddSubcase, TeamComment } from "@/components/planning/team-forms";
import { AppHeader } from "@/components/app-header";
import { Card, PAGE, StatusBadge } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useTeamCase, useTeamPeople, useTeamUpdateCase, type TeamCase } from "@/lib/queries";

/**
 * A case opened from team planning (decision 2026-12-26, 0036): the organization's admin sees the
 * title and the metadata – not the description, the thread or the files – and may change the
 * deadline, the time left, the assignee and the resources, add subcases and write a comment (0038).
 * Every change is logged in the case's thread. A clear way back to the team view as it was left.
 */
export default function TeamCasePage() {
  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <Suspense fallback={null}>
          <TeamCaseView />
        </Suspense>
      </main>
    </>
  );
}

function TeamCaseView() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const org = params.get("org");
  const from = params.get("from");
  const back = from?.startsWith("/planning/team") ? from : `/planning/team${org ? `?org=${org}` : ""}`;
  const query = useTeamCase(org, id);
  const c = query.data;
  const people = useTeamPeople(org).data ?? [];
  const [setup, setSetup] = useState(false);
  const canSetUp = useCanSetUpFields(id);

  return (
    <>
      <Link href={back} className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700">
        ← {t("planning.backToTeam")}
      </Link>
      {query.isPending && org && <p className="mt-6 text-sm text-zinc-500">{t("common.loading")}</p>}
      {(query.isError || !org) && <p className="mt-6 text-sm text-red-600">{errorText(query.error ?? new Error("not_found"))}</p>}
      {c && org && (
        <div className="mt-4 max-w-2xl space-y-4">
          <Card>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                {c.project_title && <p className="text-xs text-zinc-500">{c.project_title}</p>}
                <h1 className="text-2xl font-semibold">{c.title}</h1>
              </div>
              <StatusBadge status={c.status} />
            </div>
            <p className="mt-2 text-xs text-zinc-500">{t("planning.teamCaseHelp")}</p>
            {c.has_access && (
              <Link href={`/cases/${c.id}?from=${encodeURIComponent(back)}`} className="mt-2 inline-block text-sm text-blue-700 hover:underline">
                {t("planning.openFull")} →
              </Link>
            )}
          </Card>
          <Card title={setup ? t("fields.title") : t("planning.openCase")}
            actions={canSetUp ? <FieldsGear open={setup} onToggle={() => setSetup(!setup)} /> : undefined}>
            {setup && canSetUp
              ? <FieldsSettings caseId={c.id} people={people} me={undefined} onDone={() => setSetup(false)} />
              : <TeamCaseForm key={c.id} org={org} c={c} />}
          </Card>
          <Card title={t("planning.addSubcase")}>
            <AddSubcase org={org} parent={c.id} people={people} />
          </Card>
          <Card title={t("planning.comment")}>
            <TeamComment org={org} caseId={c.id} />
          </Card>
        </div>
      )}
    </>
  );
}

function TeamCaseForm({ org, c }: { org: string; c: TeamCase }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const people = useTeamPeople(org).data ?? [];
  const update = useTeamUpdateCase(org, c.id);
  const [due, setDue] = useState(c.due_date ?? "");
  const [assignee, setAssignee] = useState(c.assignee_id ?? "");
  const [hours, setHours] = useState(minutesToHours(c.remaining_minutes ?? 0));
  const remaining = hoursToMinutes(hours);
  const [saved, setSaved] = useState(false);
  const changed = due !== (c.due_date ?? "") || assignee !== (c.assignee_id ?? "") || (remaining ?? 0) !== (c.remaining_minutes ?? 0);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!due || !assignee || remaining === undefined) return;
    setSaved(false);
    update.mutate({ due, assignee, remaining: remaining ?? 0 }, { onSuccess: () => setSaved(true) });
  };

  return (
    <>
    <form onSubmit={submit} className="space-y-3 text-sm">
      <Field label={t("case.dueDate")}>
        <input type="date" required value={due} onChange={(e) => { setDue(e.target.value); setSaved(false); }} className={INPUT} />
      </Field>
      <Field label={t("case.assignee")}>
        <select required value={assignee} onChange={(e) => { setAssignee(e.target.value); setSaved(false); }} className={INPUT}>
          {!assignee && <option value="">{t("case.noAssignee")}</option>}
          {c.assignee_id && !people.some((p) => p.user_id === c.assignee_id) && (
            <option value={c.assignee_id}>{t("planning.notInTeam")}</option>
          )}
          {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name ?? t("common.unknown")}</option>)}
        </select>
      </Field>
      <Field label={t("case.remainingHours")}>
        <input inputMode="decimal" value={hours} onChange={(e) => { setHours(e.target.value); setSaved(false); }}
          aria-invalid={remaining === undefined} className={`${INPUT} ${remaining === undefined ? "border-red-400" : ""}`} />
      </Field>
      <Field label={t("case.priority")}>
        <span>{c.priority != null ? t(`case.priorityLevel.p${c.priority as (typeof PRIORITIES)[number]}`) : t("case.priorityNone")}</span>
      </Field>
      {c.start_date && (
        <Field label={t("case.startDate")}><span>{format.date(c.start_date)}</span></Field>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={!changed || update.isPending}
          className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
          {t("common.save")}
        </button>
        {saved && <span className="text-xs text-emerald-700">{t("planning.savedToThread")}</span>}
      </div>
      {update.isError && <p className="text-xs text-red-600">{errorText(update.error)}</p>}
    </form>
    <div className="mt-3 border-t border-zinc-200 pt-3">
      <CaseHelpers caseId={c.id} org={org} remaining={c.remaining_minutes} assigneeId={c.assignee_id} helpers={c.helpers}
        candidates={people.map((p) => ({ user_id: p.user_id, name: p.display_name ?? t("common.unknown") }))} />
    </div>
    </>
  );
}

const INPUT = "w-full rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm disabled:bg-zinc-50";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[6.5rem_1fr] items-center gap-2">
      <span className="text-xs text-zinc-500">{label}</span>
      {children}
    </label>
  );
}
