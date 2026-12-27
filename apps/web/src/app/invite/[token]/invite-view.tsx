"use client";

import { useParams, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Card, PAGE } from "@/components/ui";
import { useErrorText } from "@/lib/i18n";
import { useAnswerByLink, useInvitationByLink } from "@/lib/queries";

/**
 * The invitation link (0052): opening it while signed in with any account – typically a private
 * one – proves the invited address is mine. Accepting adds the address and joins the company.
 */
export function InviteView() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const router = useRouter();
  const { token } = useParams<{ token: string }>();
  const invitation = useInvitationByLink(token);
  const answer = useAnswerByLink(token);
  const v = invitation.data;

  return (
    <main className={`${PAGE} py-6`}>
      <Card title={t("orgInvite.title")} className="mx-auto max-w-xl">
        {invitation.isPending && <p className="text-sm text-zinc-500">…</p>}
        {invitation.isError && <p className="text-sm text-red-600">{errorText(invitation.error)}</p>}
        {invitation.isSuccess && !v && <p className="text-sm text-zinc-600">{t("orgInvite.unknown")}</p>}
        {v && v.state === "expired" && <p className="text-sm text-zinc-600">{t("orgInvite.expired", { org: v.org_name })}</p>}
        {v && v.state === "answered" && <p className="text-sm text-zinc-600">{t("orgInvite.answered")}</p>}
        {v && v.state === "open" && (
          <div className="space-y-3 text-sm">
            <p>{t(v.role === "admin" ? "orgInvite.askAdmin" : "orgInvite.ask", { org: v.org_name, who: v.invited_by_name ?? t("common.unknown"), email: v.email })}</p>
            <p className="text-zinc-600">{t("orgInvite.meaning", { org: v.org_name })}</p>
            {!v.mine && <p className="text-zinc-600">{t("orgInvite.addsAddress", { email: v.email })}</p>}
            <div className="flex items-center gap-3 pt-1">
              <button type="button" disabled={answer.isPending}
                onClick={() => answer.mutate(true, { onSuccess: () => router.push("/inbox") })}
                className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
                {t("orgInvite.accept")}
              </button>
              <button type="button" disabled={answer.isPending}
                onClick={() => answer.mutate(false, { onSuccess: () => router.push("/inbox") })}
                className="text-sm text-zinc-600 hover:text-zinc-900">
                {t("orgInvite.decline")}
              </button>
            </div>
            {answer.isError && <p className="text-xs text-red-600">{errorText(answer.error)}</p>}
          </div>
        )}
      </Card>
    </main>
  );
}
