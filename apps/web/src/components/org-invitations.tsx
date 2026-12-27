"use client";

import { useTranslation } from "react-i18next";
import { useErrorText } from "@/lib/i18n";
import { useAnswerOrgInvitation, useMe, useMyOrgInvitations } from "@/lib/queries";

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
  if (invitations.length === 0) return null;
  return (
    <div className={`space-y-2 ${className}`}>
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
