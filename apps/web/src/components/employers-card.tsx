"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { mondayOf, todayIso } from "@orbicase/shared";
import { CycleGrid, cycleMinutes, cycleValue, type CycleValue } from "@/components/planning/cycle-grid";
import { BarButton, Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useEmploymentChange, useMyEmployers, type MyEmployer } from "@/lib/queries";

/**
 * My employers (0053, 3.I) – shown only with more than one. The primary employer has the time;
 * the person chooses it and who pays the license. A secondary employer has no planning, or own
 * time on top of the primary time (e.g. 10 h a week in one's own firm).
 */
export function EmployersCard({ me }: { me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const employers = useMyEmployers(me).data ?? [];
  const change = useEmploymentChange(me);
  if (employers.length < 2) return null;
  const primary = employers.find((e) => e.is_primary)?.org_id ?? employers[0].org_id;
  const license = employers.find((e) => e.pays_license)?.org_id ?? primary;

  return (
    <Card title={t("employers.title")} className="mt-6">
      <p className="text-sm text-zinc-500">{t("employers.help")}</p>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-zinc-500">
            <th className="py-1 font-normal">{t("employers.company")}</th>
            <th className="w-36 py-1 text-center font-normal">{t("employers.primary")}</th>
            <th className="w-36 py-1 text-center font-normal">{t("employers.license")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {employers.map((e) => (
            <tr key={e.org_id}>
              <td className="py-2">{e.name}</td>
              <td className="py-2 text-center">
                <input type="radio" name="primary" checked={e.org_id === primary} disabled={change.isPending}
                  aria-label={`${t("employers.primary")}: ${e.name}`}
                  onChange={() => change.mutate({ kind: "choose", primary: e.org_id, license })} />
              </td>
              <td className="py-2 text-center">
                <input type="radio" name="license" checked={e.org_id === license} disabled={change.isPending}
                  aria-label={`${t("employers.license")}: ${e.name}`}
                  onChange={() => change.mutate({ kind: "choose", primary, license: e.org_id })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {change.isError && <p className="mt-2 text-xs text-red-600">{errorText(change.error)}</p>}
      <div className="mt-4 space-y-3">
        {employers.filter((e) => e.org_id !== primary).map((e) => <OwnTime key={e.org_id} e={e} me={me} />)}
      </div>
    </Card>
  );
}

function OwnTime({ e, me }: { e: MyEmployer; me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = useEmploymentChange(me);
  const [editing, setEditing] = useState(false);
  const [cycle, setCycle] = useState<CycleValue>(() => e.time_minutes
    ? cycleValue(e.time_weeks ?? 1, e.time_week1_start ?? mondayOf(todayIso()), (w, d) => e.time_minutes![w * 7 + d] ?? 0, format.decimal)
    : cycleValue(1, mondayOf(todayIso()), (_, d) => (d < 5 ? 120 : 0), format.decimal));
  const minutes = cycleMinutes(cycle);
  const perWeek = e.time_minutes ? e.time_minutes.reduce((s, m) => s + m, 0) / (e.time_weeks ?? 1) : 0;

  return (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium">{t("employers.planningAt", { org: e.name })}</span>
        <span className="text-zinc-600">
          {e.time_minutes ? t("employers.ownTimeOn", { hours: format.hours(Math.round(perWeek)) }) : t("employers.noPlanning")}
        </span>
        {!editing && e.has_planning && (
          <BarButton onClick={() => setEditing(true)}>{e.time_minutes ? t("employers.change") : t("employers.addOwnTime")}</BarButton>
        )}
        {!editing && e.time_minutes && (
          <BarButton onClick={() => change.mutate({ kind: "time", org: e.org_id, weeks: 1, week1Start: mondayOf(todayIso()), minutes: null })}>
            {t("employers.turnOff")}
          </BarButton>
        )}
      </div>
      {!e.has_planning && <p className="mt-1 text-xs text-zinc-500">{t("employers.needsPlanning")}</p>}
      {editing && (
        <div className="mt-2">
          <p className="text-xs text-zinc-500">{t("employers.ownTimeHelp", { org: e.name })}</p>
          <div className="mt-1"><CycleGrid value={cycle} onChange={setCycle} /></div>
          {minutes === null && <p className="mt-2 text-sm text-red-600">{t("planning.invalidHours")}</p>}
          <div className="mt-2 flex items-center gap-2">
            <button type="button" disabled={minutes === null || change.isPending}
              onClick={() => change.mutate({ kind: "time", org: e.org_id, weeks: cycle.weeks,
                week1Start: cycle.weeks > 1 ? cycle.week1 : mondayOf(todayIso()), minutes },
                { onSuccess: () => setEditing(false) })}
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 disabled:opacity-50">
              {t("employers.save")}
            </button>
            <BarButton onClick={() => setEditing(false)}>{t("planning.cancel")}</BarButton>
          </div>
        </div>
      )}
      {change.isError && <p className="mt-2 text-xs text-red-600">{errorText(change.error)}</p>}
    </div>
  );
}
