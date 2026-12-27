"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Avatar, BarButton, Card, PAGE } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { HandoverPanel, LeavingCard } from "@/components/handover";
import { CopyInvitationLink, useCaseMoveText } from "@/components/org-invitations";
import { EngagementStatus, ProposeEngagementCard } from "@/components/planning/engagements";
import { OrgRelation } from "@/components/org-relation";
import { LOCALES } from "@orbicase/shared";
import { PersonName } from "@/components/person-name";
import { useCaseMoveAction, useCaseMovesOut } from "@/lib/queries";
import { useSetOrgLocale, useCreateManagedOrg, useEngagements, useMyOrgs, useOrgDirectory, useManagedOrgs, useMe, useMyAdminOrgs, useOrgInvite, useOrgPeople, usePhotoUrls, useSetMemberRole } from "@/lib/queries";

/** An organization: what one sees depends on the role there (0061). Admins manage it; others see people and their engagements. */
export function OrgView() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const me = useMe().data;
  const admin = useMyAdminOrgs(me);
  if (!admin.isSuccess || !me) return <p className={`${PAGE} py-6 text-sm text-zinc-500`}>{t("common.loading")}</p>;
  return admin.data.some((o) => o.id === id) ? <AdminOrgView id={id} me={me} /> : <MemberOrgView id={id} me={me} />;
}

/** The organization's log of main cases moved out of it (0067); open ones can be moved back. */
function CaseMovesCard({ org, me }: { org: string; me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const moves = useCaseMovesOut(me, org).data ?? [];
  const act = useCaseMoveAction();
  const text = useCaseMoveText();
  if (moves.length === 0) return null;
  return (
    <Card title={t("caseMove.logTitle")} meta={`(${moves.length})`} className="mt-4">
      <p className="mb-2 text-xs text-zinc-500">{t("caseMove.logHelp")}</p>
      <ul className="divide-y divide-zinc-100 text-sm">
        {moves.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="w-24 shrink-0 text-xs text-zinc-500">{format.date(m.moved_at)}</span>
            <span className="min-w-0 flex-1">
              {text(m)}
              {m.comment && <span className="block text-xs text-zinc-600">{t("caseMove.comment", { comment: m.comment })}</span>}
              {m.undone_at && <span className="block text-xs text-zinc-500">{t("caseMove.undone")}</span>}
              {m.returned_at && (
                <span className="block text-xs text-zinc-500">
                  {t("caseMove.returned", { who: m.returned_by_name ?? t("common.unknown"), date: format.date(m.returned_at) })}
                </span>
              )}
            </span>
            {m.can_return && (
              <button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: m.id, action: "return" })}
                className="rounded-md border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-50 disabled:opacity-40">
                {t("caseMove.returnBack")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {act.isError && <p className="mt-2 text-xs text-red-600">{errorText(act.error)}</p>}
    </Card>
  );
}

/** For a member who is not admin: what the organization is to me, its people and my engagements there. */
function MemberOrgView({ id, me }: { id: string; me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const myOrgs = useMyOrgs(me);
  const org = (myOrgs.data ?? []).find((o) => o.id === id && o.kind !== "proposal");
  const people = useOrgDirectory(id, Boolean(org));
  const urls = usePhotoUrls((people.data ?? []).map((p) => p.avatar_path)).data ?? {};
  const atCustomer = org?.kind === "customer" || org?.kind === "managed";
  const engagements = useEngagements({ user: me, org: id }, atCustomer);
  return (
    <main className={`${PAGE} py-6`}>
      <h1 className="text-xl font-semibold">{org?.name ?? t("org.title")}</h1>
      {org && <p className="mt-1"><OrgRelation org={org} /></p>}
      {!org && myOrgs.isSuccess && <p className="mt-4 text-sm text-zinc-500">{t("org.notMember")}</p>}
      {people.isError && <p className="mt-4 text-sm text-red-600">{errorText(people.error)}</p>}
      {org && (
        <Card title={atCustomer ? t("org.contacts") : t("org.colleagues")} meta={people.data ? `(${people.data.length})` : null} className="mt-4">
          {atCustomer && <p className="mb-2 text-sm text-zinc-500">{t("org.contactsHelp")}</p>}
          <ul className="divide-y divide-zinc-100 text-sm">
            {(people.data ?? []).map((p) => {
              const name = p.user_id === me ? t("common.you") : p.display_name;
              return (
                <li key={p.user_id} className="flex items-center justify-between gap-3 py-2">
                  <PersonName id={p.user_id} org={id} className="flex min-w-0 items-center gap-2">
                    <Avatar name={name} src={p.avatar_path ? urls[p.avatar_path] : undefined} />
                    <span className="truncate">{name}</span>
                  </PersonName>
                  <span className="text-xs text-zinc-500">{t(`org.roles.${p.role as "owner" | "admin" | "member"}`)}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {atCustomer && (
        <Card title={t("org.myEngagements")} className="mt-4">
          <ul className="divide-y divide-zinc-100 text-sm">
            {engagements.data?.length === 0 && <li className="py-2 text-zinc-500">{t("planning.noEngagements")}</li>}
            {(engagements.data ?? []).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="tabular-nums">
                  {format.date(e.starts_on)} – {e.ends_on ? format.date(e.ends_on) : t("planning.untilFurther")}
                  <span className="ml-2 text-xs text-zinc-600">{t("planning.perWeek", { hours: format.hours(Math.round(e.minutes.reduce((s, m) => s + m, 0) / e.weeks)) })}</span>
                </span>
                <EngagementStatus e={e} />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-zinc-500"><Link href="/planning" className="hover:underline">{t("org.changeInPlanning")}</Link></p>
        </Card>
      )}
    </main>
  );
}

/** An organization's people, for its admins (3.I, 0051): members, open invitations, invite. */
function AdminOrgView({ id, me }: { id: string; me: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const org = (useMyAdminOrgs(me).data ?? []).find((o) => o.id === id);
  const people = useOrgPeople(id);
  const rows = people.data ?? [];
  const members = rows.filter((r) => r.user_id).sort((a, b) => (a.display_name ?? "").localeCompare(b.display_name ?? ""));
  const invited = rows.filter((r) => r.invitation_id);
  const urls = usePhotoUrls(members.map((m) => m.avatar_path)).data ?? {};
  const change = useOrgInvite(id);
  const setRole = useSetMemberRole(id);
  const [handing, setHanding] = useState<string | null>(null);

  return (
    <main className={`${PAGE} py-6`}>
        <h1 className="text-xl font-semibold">{org?.name ?? t("org.title")}</h1>
        {org?.managed_by_org_id && <p className="mt-1 text-sm text-zinc-500">{t("org.managedNote")}</p>}
        {people.isError && <p className="mt-4 text-sm text-red-600">{errorText(people.error)}</p>}
        <LeavingCard org={id} onOpen={setHanding} />
        <CaseMovesCard org={id} me={me} />

        <Card title={t("org.members")} meta={members.length > 0 ? `(${members.length})` : null} className="mt-4">
          <ul className="divide-y divide-zinc-100 text-sm">
            {members.map((m) => {
              const name = m.user_id === me ? t("common.you") : (m.display_name ?? t("common.unknown"));
              return (
                <li key={m.user_id} className="py-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <PersonName id={m.user_id} org={id} className="flex min-w-0 items-center gap-2">
                      <Avatar name={name} src={m.avatar_path ? urls[m.avatar_path] : undefined} />
                      <span className="truncate">{name}</span>
                    </PersonName>
                    {m.address && <span className="truncate text-xs text-zinc-500">{m.address}</span>}
                    {m.leaving && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{t("handover.leaving")}</span>}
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
                  {handing !== m.user_id && (
                    <BarButton onClick={() => setHanding(m.user_id)}>{m.leaving ? t("handover.handOver") : t("handover.endShort")}</BarButton>
                  )}
                  </div>
                  {handing === m.user_id && (
                    <HandoverPanel org={id} user={m.user_id!} name={name} members={members} onClose={() => setHanding(null)} />
                  )}
                </li>
              );
            })}
          </ul>
          {setRole.isError && <p className="mt-2 text-xs text-red-600">{errorText(setRole.error)}</p>}
        </Card>

        {org && !org.managed_by_org_id && <ManagedOrgsCard manager={id} />}
        {org && <div className="mt-4"><ProposeEngagementCard org={id} /></div>}
        {org && <OrgLanguage org={org} me={me} />}

        {org && !org.managed_by_org_id && <Card title={t("org.invite")} className="mt-4">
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
        </Card>}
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

/** Customer organizations this company manages for customers outside the system (0056). */
function ManagedOrgsCard({ manager }: { manager: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const orgs = useManagedOrgs(manager).data ?? [];
  const create = useCreateManagedOrg(manager);
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    create.mutate(name.trim(), { onSuccess: () => { setName(""); setOpen(false); } });
  };
  return (
    <Card title={t("org.managedTitle")} className="mt-4"
      actions={!open && <BarButton onClick={() => setOpen(true)}>{t("org.newManaged")}</BarButton>}>
      <p className="text-sm text-zinc-500">{t("org.managedHelp")}</p>
      {open && (
        <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("org.managedName")} aria-label={t("org.managedName")}
            maxLength={200} autoFocus className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 text-sm" />
          <button type="submit" disabled={!name.trim() || create.isPending}
            className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {t("org.createManaged")}
          </button>
          <BarButton onClick={() => setOpen(false)}>{t("planning.cancel")}</BarButton>
        </form>
      )}
      {create.isError && <p className="mt-2 text-xs text-red-600">{errorText(create.error)}</p>}
      {orgs.length > 0 && (
        <ul className="mt-3 divide-y divide-zinc-100 text-sm">
          {orgs.map((o) => (
            <li key={o.id} className="flex items-center gap-3 py-2">
              <Link href={`/org/${o.id}`} className="flex-1 hover:underline">{o.name}</Link>
              <span className="text-xs text-zinc-500">{t("org.memberCount", { count: o.members })}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The organization's default language: for members who have not chosen their own. */
function OrgLanguage({ org, me }: { org: { id: string; locale: string }; me: string | null | undefined }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const set = useSetOrgLocale(me);
  return (
    <Card title={t("settings.orgLanguage")} className="mt-4">
      <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-zinc-500">{t("settings.orgLanguageHelp")}</span>
        <select value={org.locale} onChange={(e) => set.mutate({ orgId: org.id, locale: e.target.value })}
          className="rounded-md border border-zinc-300 px-2 py-1">
          {LOCALES.map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
        </select>
      </label>
      {set.isError && <p className="mt-2 text-sm text-red-600">{errorText(set.error)}</p>}
    </Card>
  );
}
