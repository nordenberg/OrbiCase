"use client";

import { useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Avatar, Card, PAGE } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { CopyInvitationLink } from "@/components/org-invitations";
import { useMe, useMyAdminOrgs, useOrgInvite, useOrgPeople, usePhotoUrls, useSetMemberRole } from "@/lib/queries";

/** An organization's people, for its admins (3.I, 0051): members, open invitations, invite. */
export function OrgView() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const { id } = useParams<{ id: string }>();
  const me = useMe().data;
  const org = (useMyAdminOrgs(me).data ?? []).find((o) => o.id === id);
  const people = useOrgPeople(id);
  const rows = people.data ?? [];
  const members = rows.filter((r) => r.user_id).sort((a, b) => (a.display_name ?? "").localeCompare(b.display_name ?? ""));
  const invited = rows.filter((r) => r.invitation_id);
  const urls = usePhotoUrls(members.map((m) => m.avatar_path)).data ?? {};
  const change = useOrgInvite(id);
  const setRole = useSetMemberRole(id);

  return (
    <main className={`${PAGE} py-6`}>
        <h1 className="text-xl font-semibold">{org?.name ?? t("org.title")}</h1>
        {people.isError && <p className="mt-4 text-sm text-red-600">{errorText(people.error)}</p>}

        <Card title={t("org.members")} meta={members.length > 0 ? `(${members.length})` : null} className="mt-4">
          <ul className="divide-y divide-zinc-100 text-sm">
            {members.map((m) => {
              const name = m.user_id === me ? t("common.you") : (m.display_name ?? t("common.unknown"));
              return (
                <li key={m.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <Avatar name={name} src={m.avatar_path ? urls[m.avatar_path] : undefined} />
                    <span className="truncate">{name}</span>
                    {m.address && <span className="truncate text-xs text-zinc-500">{m.address}</span>}
                  </span>
                  <span className="text-xs text-zinc-500">{t(m.employment === "primary" ? "org.employee" : m.employment === "secondary" ? "org.secondaryEmployee" : "org.customerMember")}</span>
                  {m.role === "owner" ? (
                    <span className="w-32 text-right text-xs text-zinc-600">{t("org.roles.owner")}</span>
                  ) : (
                    <select value={m.role} disabled={setRole.isPending} aria-label={t("people.role")}
                      onChange={(e) => setRole.mutate({ user: m.user_id!, role: e.target.value === "admin" ? "admin" : "member" })}
                      className="w-32 rounded-md border border-zinc-300 px-1.5 py-0.5 text-xs">
                      <option value="member">{t("org.roles.member")}</option>
                      <option value="admin">{t("org.roles.admin")}</option>
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
          {setRole.isError && <p className="mt-2 text-xs text-red-600">{errorText(setRole.error)}</p>}
        </Card>

        <Card title={t("org.invite")} className="mt-4">
          <InviteForm org={id} />
          {invited.length > 0 && (
            <ul className="mt-4 divide-y divide-zinc-100 border-t border-zinc-200 text-sm">
              {invited.map((v) => (
                <li key={v.invitation_id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 truncate">{v.invited_email}</span>
                  <span className={`text-xs ${v.expired ? "text-red-700" : "text-zinc-500"}`}>
                    {v.expired ? t("org.expired") : t("org.invitedAt", { date: format.date(v.invited_at!) })}
                  </span>
                  {!v.expired && <CopyInvitationLink id={v.invitation_id!} />}
                  <span className="text-xs text-zinc-600">{t(`org.roles.${v.role as "admin" | "member"}`)}</span>
                  <button type="button" onClick={() => change.mutate({ kind: "cancel", id: v.invitation_id! })}
                    className="text-xs text-zinc-400 hover:text-red-700">{t("org.cancelInvite")}</button>
                </li>
              ))}
            </ul>
          )}
          {change.isError && <p className="mt-2 text-xs text-red-600">{errorText(change.error)}</p>}
        </Card>
    </main>
  );
}

function InviteForm({ org }: { org: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const invite = useOrgInvite(org);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [sent, setSent] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!address) return;
    invite.mutate({ kind: "invite", email: address, role }, { onSuccess: () => { setSent(address.toLowerCase()); setEmail(""); } });
  };
  return (
    <form onSubmit={submit} className="space-y-2 text-sm">
      <p className="text-zinc-500">{t("org.inviteHelp")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="email" required value={email} onChange={(e) => { setEmail(e.target.value); setSent(null); }}
          placeholder={t("people.emailPlaceholder")} aria-label={t("people.emailPlaceholder")}
          className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 text-sm" />
        <select value={role} onChange={(e) => setRole(e.target.value === "admin" ? "admin" : "member")} aria-label={t("people.role")}
          className="rounded-md border border-zinc-300 px-2 py-1 text-sm">
          <option value="member">{t("org.roles.member")}</option>
          <option value="admin">{t("org.roles.admin")}</option>
        </select>
        <button type="submit" disabled={!email.trim() || invite.isPending}
          className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
          {t("org.sendInvite")}
        </button>
      </div>
      {sent && <p className="text-xs text-emerald-700">{t("org.inviteSent", { email: sent })}</p>}
      {invite.isError && <p className="text-xs text-red-600">{errorText(invite.error)}</p>}
    </form>
  );
}
