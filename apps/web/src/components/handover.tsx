"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { PersonPicker } from "@/components/person-picker";
import { Avatar, BarButton, Card } from "@/components/ui";
import { PersonName } from "@/components/person-name";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useHandover, useHandoverCases, useMe, useOrgLeaving, usePhotoUrls, type OrgPerson } from "@/lib/queries";

/**
 * Ending someone's membership (0057, 3.I): open cases where they are the assignee or the only
 * owner go to someone else first. Until the list is empty the membership is "leaving".
 */
export function HandoverPanel({ org, user, name, members, onClose }: {
  org: string; user: string; name: string; members: OrgPerson[]; onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const me = useMe().data;
  const cases = useHandoverCases(org, user);
  const change = useHandover(org);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [all, setAll] = useState("");
  const [left, setLeft] = useState<number | null>(null);
  const candidates = members
    .filter((m) => m.user_id && m.user_id !== user && !m.leaving)
    .map((m) => ({ user_id: m.user_id!, name: m.display_name }));
  const rows = cases.data ?? [];
  const leaving = members.find((m) => m.user_id === user)?.leaving ?? false;

  const handAll = async () => {
    for (const c of rows) await change.mutateAsync({ kind: "case", caseId: c.case_id, from: user, to: all });
  };

  return (
    <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
      <p className="font-medium">{t("handover.title", { name })}</p>
      <p className="mt-0.5 text-xs text-zinc-600">{t("handover.help")}</p>
      {cases.isError && <p className="mt-2 text-xs text-red-600">{errorText(cases.error)}</p>}
      {cases.isSuccess && rows.length === 0 && <p className="mt-2 text-zinc-700">{t("handover.nothing")}</p>}
      {rows.length > 1 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-zinc-600">{t("handover.sameForAll")}</span>
          <PersonPicker value={all} onChange={setAll} candidates={candidates} org={org} me={me} label={t("handover.sameForAll")}
            className="min-w-48" />
          <button type="button" disabled={!all || change.isPending} onClick={() => void handAll()}
            className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {t("handover.handAll")}
          </button>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="mt-2 divide-y divide-amber-100">
          {rows.map((c) => (
            <li key={c.case_id} className="flex flex-wrap items-center gap-2 py-1.5">
              <Link href={`/cases/${c.case_id}`} className="min-w-0 flex-1 truncate hover:underline">{c.title}</Link>
              <span className="text-xs text-zinc-500">
                {[c.is_assignee && t("handover.assignee"), c.is_sole_owner && t("handover.soleOwner")].filter(Boolean).join(" · ")}
                {c.due_date ? ` · ${format.date(c.due_date)}` : ""}
              </span>
              <PersonPicker value={picked[c.case_id] ?? ""} onChange={(id) => setPicked((p) => ({ ...p, [c.case_id]: id }))}
                candidates={candidates} org={org} me={me} label={t("handover.to")} className="min-w-44" />
              <button type="button" disabled={!picked[c.case_id] || change.isPending}
                onClick={() => change.mutate({ kind: "case", caseId: c.case_id, from: user, to: picked[c.case_id] })}
                className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs hover:bg-zinc-50 disabled:opacity-40">
                {t("handover.handOver")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!leaving && (
          <button type="button" disabled={change.isPending}
            onClick={() => change.mutate({ kind: "end", user }, { onSuccess: (n) => { setLeft(n); if (n === 0) onClose(); } })}
            className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-600 disabled:opacity-40">
            {t("handover.end")}
          </button>
        )}
        <BarButton onClick={onClose}>{t("handover.close")}</BarButton>
        {(leaving || (left ?? 0) > 0) && rows.length > 0 && <span className="text-xs text-amber-900">{t("handover.pending")}</span>}
      </div>
      {change.isError && <p className="mt-2 text-xs text-red-600">{errorText(change.error)}</p>}
    </div>
  );
}

/** Who is leaving, and whose engagement ends within 14 days – with what they still hold. */
export function LeavingCard({ org, onOpen }: { org: string; onOpen: (user: string) => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const people = useOrgLeaving(org).data ?? [];
  const urls = usePhotoUrls(people.map((p) => p.avatar_path)).data ?? {};
  if (people.length === 0) return null;
  return (
    <Card title={t("handover.leavingTitle")} className="mt-4">
      <ul className="divide-y divide-zinc-100 text-sm">
        {people.map((p) => {
          const name = p.display_name ?? t("common.unknown");
          return (
            <li key={p.user_id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <PersonName id={p.user_id} org={org} className="flex min-w-0 items-center gap-2">
                  <Avatar name={name} src={p.avatar_path ? urls[p.avatar_path] : undefined} />
                  <span className="truncate">{name}</span>
                </PersonName>
              </span>
              <span className={`text-xs ${p.leaving ? "text-amber-900" : "text-zinc-500"}`}>
                {p.leaving ? t("handover.leaving") : t("handover.endsOn", { date: p.ends_on ? format.date(p.ends_on) : "" })}
              </span>
              <span className="text-xs text-zinc-600">{t("handover.openCases", { count: p.open_cases })}</span>
              {p.open_cases > 0 && <BarButton onClick={() => onOpen(p.user_id)}>{t("handover.handOver")}</BarButton>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
