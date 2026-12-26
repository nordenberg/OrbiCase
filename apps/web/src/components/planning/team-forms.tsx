"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { hoursToMinutes } from "@orbicase/shared";
import { useErrorText } from "@/lib/i18n";
import { useTeamAddSubcase, useTeamPostMessage, type PlanningPerson } from "@/lib/queries";

export const INPUT = "rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";
const BUTTON = "rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40";

export type SubcaseDraft = { title: string; assignee: string; due: string; hours: string };
export const emptySubcase = (assignee = ""): SubcaseDraft => ({ title: "", assignee, due: "", hours: "" });

/** A draft subcase is ready when it has a title and an assignee and its hours read. */
export function readSubcase(d: SubcaseDraft) {
  const remaining = hoursToMinutes(d.hours);
  if (!d.title.trim() || !d.assignee || remaining === undefined) return null;
  return { title: d.title.trim(), assignee: d.assignee, due: d.due || null, remaining };
}

/** One subcase's fields: title, assignee, deadline, hours (empty: the usual defaults). */
export function SubcaseFields({ value, onChange, people }: {
  value: SubcaseDraft; onChange: (v: SubcaseDraft) => void; people: PlanningPerson[];
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<SubcaseDraft>) => onChange({ ...value, ...patch });
  return (
    <div className="grid grid-cols-[1fr_10rem_9rem_4.5rem] gap-2">
      <input value={value.title} onChange={(e) => set({ title: e.target.value })} placeholder={t("planning.subcaseTitle")}
        aria-label={t("planning.subcaseTitle")} maxLength={500} className={INPUT} />
      <select value={value.assignee} onChange={(e) => set({ assignee: e.target.value })} aria-label={t("case.assignee")} className={INPUT}>
        <option value="">{t("case.assignee")}…</option>
        {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name ?? t("common.unknown")}</option>)}
      </select>
      <input type="date" value={value.due} onChange={(e) => set({ due: e.target.value })} aria-label={t("case.dueDate")} className={INPUT} />
      <input inputMode="decimal" value={value.hours} onChange={(e) => set({ hours: e.target.value })} placeholder="2"
        aria-label={t("case.remainingHours")} aria-invalid={hoursToMinutes(value.hours) === undefined} className={`${INPUT} text-right`} />
    </div>
  );
}

/** Add a subcase from team planning, also without access to what it goes under. */
export function AddSubcase({ org, parent, people }: { org: string; parent: string; people: PlanningPerson[] }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const add = useTeamAddSubcase(org, parent);
  const [draft, setDraft] = useState(emptySubcase());
  const [done, setDone] = useState(false);
  const ready = readSubcase(draft);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    add.mutate(ready, { onSuccess: () => { setDraft(emptySubcase(draft.assignee)); setDone(true); } });
  };
  return (
    <form onSubmit={submit} className="space-y-2 text-sm">
      <p className="text-xs text-zinc-500">{t("planning.addSubcaseHelp")}</p>
      <SubcaseFields value={draft} onChange={(v) => { setDraft(v); setDone(false); }} people={people} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={!ready || add.isPending} className={BUTTON}>{t("planning.addSubcase")}</button>
        {done && <span className="text-xs text-emerald-700">{t("planning.subcaseAdded")}</span>}
      </div>
      {add.isError && <p className="text-xs text-red-600">{errorText(add.error)}</p>}
    </form>
  );
}

/** A comment from team planning: it goes into the thread, marked, and I cannot read the thread. */
export function TeamComment({ org, caseId }: { org: string; caseId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const post = useTeamPostMessage(org, caseId);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    post.mutate(text, { onSuccess: () => { setText(""); setSent(true); } });
  };
  return (
    <form onSubmit={submit} className="space-y-2 text-sm">
      <p className="text-xs text-zinc-500">{t("planning.commentHelp")}</p>
      <textarea value={text} onChange={(e) => { setText(e.target.value); setSent(false); }} rows={3} maxLength={100000}
        aria-label={t("planning.comment")} className={`${INPUT} w-full`} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={!text.trim() || post.isPending} className={BUTTON}>{t("planning.sendComment")}</button>
        {sent && <span className="text-xs text-emerald-700">{t("planning.commentSent")}</span>}
      </div>
      {post.isError && <p className="text-xs text-red-600">{errorText(post.error)}</p>}
    </form>
  );
}
