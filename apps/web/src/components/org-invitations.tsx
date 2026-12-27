"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useErrorText } from "@/lib/i18n";
import { useErrorText as useErr, useFormat } from "@/lib/i18n";
import { type CaseMove, useCaseMoveAction, useCaseMovesOut } from "@/lib/queries";
import { invitationLink, useAnswerOrgInvitation, useEngagementNews, useEngagementRequests, type EngagementRequest, useMarkEngagementSeen, useMe, useMyOrgInvitations, usePlanningChange } from "@/lib/queries";

/**
 * Invitations to become an employee of an organization (3.I, 0051), shown where I will see them:
 * on top of the inbox and in Settings. Accepting makes it my own organization.
 */
export function OrgInvitations({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const invitations = useMyOrgInvitations(me).data ?? [];
  const answer = useAnswerOrgInvitation(me);
  if (invitations.length === 0) return (
    <div className={`space-y-2 ${className}`}>
      <CaseMoveNotices />
      <EngagementNotices />
    </div>
  );
  return (
    <div className={`space-y-2 ${className}`}>
      <CaseMoveNotices />
      <EngagementNotices />
      {invitations.map((v) => (
        <div key={v.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1">
            {t(v.role === "admin" ? "orgInvite.askAdmin" : "orgInvite.ask", { org: v.org_name, who: v.invited_by_name ?? t("common.unknown"), email: v.email })}
            <span className="block text-xs text-zinc-600">{t("orgInvite.meaning", { org: v.org_name })}</span>
          </p>
          <button type="button" disabled={answer.isPending} onClick={() => answer.mutate({ id: v.id, accept: true })}
            className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {t("orgInvite.accept")}
          </button>
          <button type="button" disabled={answer.isPending} onClick={() => answer.mutate({ id: v.id, accept: false })}
            className="text-sm text-zinc-600 hover:text-zinc-900">
            {t("orgInvite.decline")}
          </button>
        </div>
      ))}
      {answer.isError && <p className="text-xs text-red-600">{errorText(answer.error)}</p>}
    </div>
  );
}

/** Copies an open invitation's link, for the admin to send until the app sends email (0052). */
export function CopyInvitationLink({ id }: { id: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await invitationLink(id));
      setState("copied");
      setTimeout(() => setState("idle"), 2500);
    } catch {
      setState("failed");
    }
  };
  return (
    <button type="button" onClick={() => void copy()} className="text-xs text-sky-700 hover:underline">
      {state === "copied" ? t("orgInvite.copied") : state === "failed" ? t("orgInvite.copyFailed") : t("orgInvite.copyLink")}
    </button>
  );
}

/**
 * Engagements for me (0056): a customer's proposal waiting for my answer, or an engagement my
 * employer started for me – shown until I have answered or seen it.
 */
/** A round of proposals (0063) shows as one notice: the first row and all of the round. */
function batches(rows: EngagementRequest[]) {
  const out = new Map<string, EngagementRequest[]>();
  for (const r of rows) out.set(r.batch_id, [...(out.get(r.batch_id) ?? []), r]);
  return [...out.values()].map((all) => ({ r: all[0], all }));
}

/** One line about a case moved out of an organization (0067), for the notice and the org's log. */
export function useCaseMoveText() {
  const { t } = useTranslation();
  return (m: CaseMove) => t("caseMove.notice", {
    who: m.moved_by_name ?? t("common.unknown"), title: m.case_title, from: m.from_name,
    to: m.to_private ? t("caseMove.private") : (m.to_name ?? t("common.unknown")),
    cases: t("caseMove.cases", { count: m.cases }), files: t("caseMove.files", { count: m.files }),
  });
}

/** As an admin: a main case left one of my organizations; I may take it back within 30 days. */
function CaseMoveNotices() {
  const { t } = useTranslation();
  const errorText = useErr();
  const format = useFormat();
  const me = useMe().data;
  const moves = useCaseMovesOut(me, null).data ?? [];
  const act = useCaseMoveAction();
  const text = useCaseMoveText();
  if (moves.length === 0) return null;
  return (
    <>
      {moves.map((m) => (
        <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1">
            {text(m)}
            {m.comment && <span className="block text-zinc-700">{t("caseMove.comment", { comment: m.comment })}</span>}
            {m.can_return && (
              <span className="block text-xs text-zinc-600">
                {t("caseMove.returnHelp", { org: m.from_name, date: format.date(new Date(new Date(m.moved_at).getTime() + 30 * 86400000).toISOString()) })}
              </span>
            )}
          </p>
          {m.can_return && (
            <button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: m.id, action: "return" })}
              className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
              {t("caseMove.returnBack")}
            </button>
          )}
          <button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: m.id, action: "dismiss" })}
            className="text-sm text-zinc-600 hover:text-zinc-900">
            {t("caseMove.ok")}
          </button>
        </div>
      ))}
      {act.isError && <p className="text-sm text-red-600">{errorText(act.error)}</p>}
    </>
  );
}

function EngagementNotices({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  const errorText = useErr();
  const format = useFormat();
  const me = useMe().data;
  const news = useEngagementNews(me).data ?? [];
  const requests = useEngagementRequests(me).data ?? [];
  const change = usePlanningChange();
  const seen = useMarkEngagementSeen();
  if (news.length === 0 && requests.length === 0) return null;
  const periodOf = (from: string, to: string | null) => to
    ? t("engagementNotice.period", { from: format.date(from), to: format.date(to) })
    : t("engagementNotice.from", { from: format.date(from) });
  return (
    <div className={`space-y-2 ${className}`}>
      {/* As the customer's admin: a consultant's side asks for an engagement here (0061). */}
      {batches(requests).map(({ r, all }) => (
        <div key={r.batch_id} className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1">
            {r.name && <span className="mr-1 font-medium">{t("engagementNotice.named", { name: r.name })}</span>}
            {t("engagementNotice.request", {
              who: all.map((x) => x.user_name).join(", ") + (r.user_org_name ? ` (${r.user_org_name})` : ""), org: r.org_name,
              period: periodOf(r.starts_on, r.ends_on),
              hours: format.hours(Math.round(r.minutes.reduce((s, m) => s + m, 0) / Math.max(r.weeks, 1))),
            })}
            <span className="block text-xs text-zinc-600">
              {t("engagementNotice.requestMeaning", { org: r.org_name })}
              {" "}{r.contact_email ? t("engagementNotice.via", { email: r.contact_email }) : t("engagementNotice.viaAdmin")}
            </span>
          </p>
          <button type="button" disabled={change.isPending} onClick={() => change.mutate({ op: "acceptMany", ids: all.map((x) => x.id) })}
            className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {all.length > 1 ? t("engagementNotice.acceptAll") : t("planning.accept")}
          </button>
          <button type="button" disabled={change.isPending} onClick={() => change.mutate({ op: "removeMany", ids: all.map((x) => x.id) })}
            className="text-sm text-zinc-600 hover:text-zinc-900">
            {all.length > 1 ? t("engagementNotice.declineAll") : t("planning.decline")}
          </button>
          {all.length > 1 && (
            <ul className="w-full space-y-0.5 text-xs text-zinc-700">
              {all.map((x) => (
                <li key={x.id} className="flex items-center gap-3">
                  <span>{x.user_name}</span>
                  <button type="button" disabled={change.isPending} onClick={() => change.mutate({ op: "acceptEngagement", id: x.id })} className="hover:underline">{t("planning.accept")}</button>
                  <button type="button" disabled={change.isPending} onClick={() => change.mutate({ op: "removeEngagement", id: x.id })} className="text-zinc-500 hover:underline">{t("planning.decline")}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {news.map((n) => {
        const hours = format.hours(Math.round(n.minutes.reduce((s, m) => s + m, 0) / Math.max(n.weeks, 1)));
        const period = n.ends_on
          ? t("engagementNotice.period", { from: format.date(n.starts_on), to: format.date(n.ends_on) })
          : t("engagementNotice.from", { from: format.date(n.starts_on) });
        return (
          <div key={n.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm">
            <p className="min-w-0 flex-1">
              {n.state === "proposal"
                ? t("engagementNotice.proposal", { org: n.org_name, period, hours })
                : t("engagementNotice.started", { org: n.org_name, period, hours, who: n.by_name ?? t("common.unknown") })}
              <span className="block text-xs text-zinc-600">{t("engagementNotice.meaning", { org: n.org_name })}</span>
            </p>
            {n.state === "proposal" ? (
              <>
                <button type="button" disabled={change.isPending} onClick={() => change.mutate({ op: "acceptEngagement", id: n.id })}
                  className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
                  {t("planning.accept")}
                </button>
                <button type="button" disabled={change.isPending} onClick={() => change.mutate({ op: "removeEngagement", id: n.id })}
                  className="text-sm text-zinc-600 hover:text-zinc-900">
                  {t("planning.decline")}
                </button>
              </>
            ) : (
              <button type="button" disabled={seen.isPending} onClick={() => seen.mutate(n.id)}
                className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm hover:bg-zinc-50">
                {t("engagementNotice.ok")}
              </button>
            )}
          </div>
        );
      })}
      {change.isError && <p className="text-xs text-red-600">{errorText(change.error)}</p>}
    </div>
  );
}
