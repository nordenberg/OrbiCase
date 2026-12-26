"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { hoursToMinutes, minutesToHours } from "@orbicase/shared";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useSetCaseHelper, type CaseHelper } from "@/lib/queries";

type Candidate = { user_id: string; name: string };

/**
 * Resources on a case (0037): people helping with a number of hours. Their hours are taken from
 * the assignee's share; the case's time left is unchanged and caps them together. Used in the
 * case view and, with the organization, in team planning. The database checks every rule.
 */
export function CaseHelpers({ caseId, remaining, assigneeId, helpers, candidates, org, canEdit = true }: {
  caseId: string; remaining: number | null; assigneeId: string | null; helpers: CaseHelper[];
  candidates: Candidate[]; org?: string; canEdit?: boolean;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const set = useSetCaseHelper(caseId, org);
  const [user, setUser] = useState("");
  const [hours, setHours] = useState("");
  const total = remaining ?? 0;
  const given = helpers.reduce((s, h) => s + h.minutes, 0);
  const nameOf = (id: string) => candidates.find((c) => c.user_id === id)?.name ?? t("common.unknown");
  const free = candidates.filter((c) => c.user_id !== assigneeId && !helpers.some((h) => h.user_id === c.user_id));
  const minutes = hoursToMinutes(hours);

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!user || !minutes) return;
    set.mutate({ user, minutes }, { onSuccess: () => { setUser(""); setHours(""); } });
  };

  if (!canEdit && helpers.length === 0) return null;
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-zinc-700">{t("case.helpers")}</span>
        {helpers.length > 0 && (
          <span className="text-xs text-zinc-500">
            {t("case.assigneeShare", { hours: format.hours(Math.max(total - given, 0)), total: format.hours(total) })}
          </span>
        )}
      </div>
      {helpers.length === 0 && <p className="text-xs text-zinc-500">{t("case.helpersHelp")}</p>}
      {helpers.map((h) => (
        <div key={h.user_id} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{nameOf(h.user_id)}</span>
          {canEdit ? (
            <>
              <HelperHours key={h.minutes} minutes={h.minutes} onSave={(m) => set.mutate({ user: h.user_id, minutes: m })} />
              <span className="text-xs text-zinc-500">h</span>
              <button type="button" onClick={() => set.mutate({ user: h.user_id, minutes: 0 })}
                title={t("case.removeHelper")} aria-label={t("case.removeHelper")} className="px-1 text-zinc-400 hover:text-red-700">×</button>
            </>
          ) : (
            <span className="tabular-nums">{format.hours(h.minutes)} h</span>
          )}
        </div>
      ))}
      {canEdit && free.length > 0 && total - given > 0 && (
        <form onSubmit={add} className="flex items-center gap-2">
          <select value={user} onChange={(e) => setUser(e.target.value)} className={`${INPUT} min-w-0 flex-1`} aria-label={t("case.helperPerson")}>
            <option value="">{t("case.addHelper")}…</option>
            {free.map((c) => <option key={c.user_id} value={c.user_id}>{c.name}</option>)}
          </select>
          <input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder={minutesToHours(total - given)}
            aria-label={t("case.helperHoursLabel")} aria-invalid={hours !== "" && minutes === undefined}
            className={`${INPUT} w-16 text-right`} />
          <button type="submit" disabled={!user || !minutes || set.isPending}
            className="rounded-md bg-zinc-800 px-2 py-1 text-xs font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {t("case.addHelper")}
          </button>
        </form>
      )}
      {canEdit && helpers.length > 0 && total - given > 0 && (
        <p className="text-xs text-zinc-500">{t("case.helperLeft", { hours: format.hours(total - given) })}</p>
      )}
      {set.isError && <p className="text-xs text-red-600">{errorText(set.error)}</p>}
    </div>
  );
}

const INPUT = "rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";

/** A resource's hours; saved when leaving the field or pressing Enter. */
function HelperHours({ minutes, onSave }: { minutes: number; onSave: (m: number) => void }) {
  const [value, setValue] = useState(minutesToHours(minutes));
  const parsed = hoursToMinutes(value);
  const commit = () => {
    if (parsed === undefined || parsed === null) return setValue(minutesToHours(minutes));
    if (parsed !== minutes) onSave(parsed);
  };
  return (
    <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      aria-invalid={parsed === undefined} className={`${INPUT} w-16 text-right`} />
  );
}

/**
 * A participant's hours on the case, in the people list (decision 2026-12-26): the hours they
 * help with, taken from the assignee's share. Empty or 0 removes them; the database caps the sum
 * at the case's time left.
 */
export function ParticipantHours({ minutes, label, onSave }: { minutes: number; label: string; onSave: (m: number) => void }) {
  const [value, setValue] = useState(minutes ? minutesToHours(minutes) : "");
  const parsed = value.trim() === "" ? 0 : hoursToMinutes(value);
  const commit = () => {
    if (parsed === undefined || parsed === null) return setValue(minutes ? minutesToHours(minutes) : "");
    if (parsed !== minutes) onSave(parsed);
  };
  return (
    <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      aria-label={label} title={label} placeholder="–"
      aria-invalid={parsed === undefined} className="w-12 rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 text-right text-xs tabular-nums" />
  );
}
