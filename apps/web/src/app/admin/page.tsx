"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { LIST_PRICE_SEK, PLAN_TIERS, type PlanTier } from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { Avatar, Card, PAGE } from "@/components/ui";
import { useErrorText } from "@/lib/i18n";
import { CopyInvitationLink } from "@/components/org-invitations";
import { useIsSystemAdmin, useMe, usePhotoUrls, useSysChange, useSysInvitations, useSysInvite, useSysOrgMembers, useSysOrgs, type SysOrg } from "@/lib/queries";

/**
 * System admin (decision 2026-12-26, 0040): organizations, their plan, an agreed price per user
 * and their admins. Only for system admins; the database checks every call. Support access comes later.
 */
export default function AdminPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const isAdmin = useIsSystemAdmin(me);
  const orgs = useSysOrgs(isAdmin.data === true);

  return (
    <>
      <AppHeader />
      <main className={`${PAGE} space-y-4 py-6`}>
        <h1 className="text-xl font-semibold">{t("admin.title")}</h1>
        {isAdmin.isSuccess && !isAdmin.data && <p className="text-sm text-red-600">{errorText(new Error("forbidden"))}</p>}
        {isAdmin.data && (
          <>
            <p className="text-sm text-zinc-500">{t("admin.help")}</p>
            <CreateOrg />
            <Card title={t("admin.organizations")} padding="none">
              {orgs.error && <p className="px-4 py-2 text-sm text-red-600">{errorText(orgs.error)}</p>}
              {orgs.data?.length === 0 && <p className="px-4 py-3 text-sm text-zinc-500">{t("admin.none")}</p>}
              <ul className="divide-y divide-zinc-200">
                {orgs.data?.map((o) => <OrgRow key={o.id} o={o} />)}
              </ul>
              <p className="px-4 py-2 text-xs text-zinc-500">{t("admin.adminRule")}</p>
            </Card>
          </>
        )}
      </main>
    </>
  );
}

const INPUT = "rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";
const BUTTON = "rounded-md bg-zinc-800 px-3 py-1 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40";

function PlanSelect({ value, onChange }: { value: string; onChange: (v: PlanTier) => void }) {
  const { t } = useTranslation();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as PlanTier)} className={INPUT} aria-label={t("admin.plan")}>
      {PLAN_TIERS.map((p) => <option key={p} value={p}>{t(`plans.${p}`)}</option>)}
    </select>
  );
}

function CreateOrg() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const change = useSysChange();
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<PlanTier>("growth");
  const [demo, setDemo] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    change.mutate({ kind: "create", name: name.trim(), plan, demo }, { onSuccess: () => { setName(""); setDemo(false); } });
  };
  return (
    <Card title={t("admin.create")}>
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2 text-sm">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("admin.name")} aria-label={t("admin.name")}
          maxLength={200} className={`${INPUT} w-64`} />
        <PlanSelect value={plan} onChange={setPlan} />
        <label className="flex items-center gap-1.5 text-xs text-zinc-600">
          <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
          {t("admin.isDemo")}
        </label>
        <button type="submit" disabled={!name.trim() || change.isPending} className={BUTTON}>{t("admin.createButton")}</button>
        {change.isError && <p className="w-full text-xs text-red-600">{errorText(change.error)}</p>}
      </form>
    </Card>
  );
}

function OrgRow({ o }: { o: SysOrg }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const change = useSysChange();
  const invite = useSysInvite();
  const invitations = (useSysInvitations(true).data ?? []).filter((v) => v.org_id === o.id);
  const [price, setPrice] = useState(o.price_per_user_ore == null ? "" : String(o.price_per_user_ore / 100));
  const [email, setEmail] = useState("");
  const [showMembers, setShowMembers] = useState(false);
  const list = LIST_PRICE_SEK[o.plan_tier as PlanTier] ?? 0;
  const parsed = price.trim() === "" ? null : Math.round(Number(price.replace(",", ".")) * 100);
  const priceOk = parsed === null || (Number.isFinite(parsed) && parsed >= 0);

  const savePrice = () => {
    if (!priceOk || parsed === o.price_per_user_ore) return;
    change.mutate({ kind: "update", org: o.id, plan: o.plan_tier, price: parsed });
  };
  const addAdmin = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    // A company's admin says yes to an invitation (0052); demo organizations are set directly.
    if (o.is_demo) change.mutate({ kind: "admin", org: o.id, email: email.trim(), admin: true }, { onSuccess: () => setEmail("") });
    else invite.mutate({ kind: "invite", org: o.id, email: email.trim() }, { onSuccess: () => setEmail("") });
  };

  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-48 font-medium">{o.name}</span>
        {o.is_demo && <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-xs text-zinc-700">{t("admin.demo")}</span>}
        <button type="button" onClick={() => setShowMembers((v) => !v)} aria-expanded={showMembers}
          className="text-xs text-zinc-600 hover:text-zinc-900">
          <span className="inline-block w-3">{showMembers ? "▾" : "▸"}</span>{t("admin.members")}: {o.members}
        </button>
        <span className="text-xs text-zinc-500">{t("admin.licenses")}: {o.licenses}</span>
        <PlanSelect value={o.plan_tier} onChange={(p) => change.mutate({ kind: "update", org: o.id, plan: p, price: o.price_per_user_ore })} />
        <label className="flex items-center gap-1.5 text-xs text-zinc-500">
          {t("admin.price")}
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} onBlur={savePrice}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            placeholder={String(list)} aria-invalid={!priceOk} className={`${INPUT} w-20 text-right`} />
        </label>
        <span className="text-xs text-zinc-500">
          {o.price_per_user_ore == null ? t("admin.listPrice", { price: list }) : t("admin.agreed")}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-zinc-500">{t("admin.admins")}:</span>
        {o.admins.map((a) => (
          <span key={a.user_id} className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs">
            {a.name}{a.email ? ` · ${a.email}` : ""}
            <button onClick={() => a.email && change.mutate({ kind: "admin", org: o.id, email: a.email, admin: false })}
              title={t("admin.removeAdmin")} aria-label={t("admin.removeAdmin")} className="text-zinc-400 hover:text-red-700">×</button>
          </span>
        ))}
        <form onSubmit={addAdmin} className="flex items-center gap-1">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("admin.addAdmin")}
            aria-label={t("admin.addAdmin")} className={`${INPUT} w-56 text-xs`} />
          <button type="submit" disabled={!email.trim() || change.isPending || invite.isPending} className={BUTTON}>
            {o.is_demo ? t("admin.makeAdmin") : t("admin.inviteAdmin")}
          </button>
        </form>
      </div>
      {showMembers && <OrgMembers org={o.id} />}
      {invitations.length > 0 && (
        <ul className="space-y-1 text-xs">
          {invitations.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3">
              <span className="text-zinc-500">{t("admin.invited")}:</span>
              <span>{v.email}</span>
              {v.expired ? <span className="text-red-700">{t("org.expired")}</span> : <CopyInvitationLink id={v.id} />}
              <button type="button" onClick={() => invite.mutate({ kind: "cancel", id: v.id })}
                className="text-zinc-400 hover:text-red-700">{t("org.cancelInvite")}</button>
            </li>
          ))}
        </ul>
      )}
      {change.isError && <p className="text-xs text-red-600">{errorText(change.error)}</p>}
      {invite.isError && <p className="text-xs text-red-600">{errorText(invite.error)}</p>}
    </li>
  );
}

function OrgMembers({ org }: { org: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const members = useSysOrgMembers(org, true);
  const rows = members.data ?? [];
  const urls = usePhotoUrls(rows.map((m) => m.avatar_path)).data ?? {};
  if (members.isError) return <p className="text-xs text-red-600">{errorText(members.error)}</p>;
  if (members.isSuccess && rows.length === 0) return <p className="pl-4 text-xs text-zinc-500">{t("admin.noMembers")}</p>;
  return (
    <ul className="divide-y divide-zinc-100 rounded-md border border-zinc-200 bg-zinc-50 px-3">
      {rows.map((m) => {
        const name = m.display_name ?? t("common.unknown");
        return (
          <li key={m.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <span className="flex min-w-0 flex-1 items-center gap-3">
              <Avatar name={name} src={m.avatar_path ? urls[m.avatar_path] : undefined} />
              <span className="min-w-0">
                <span className="block truncate">{name}</span>
                {m.email && <span className="block truncate text-xs text-zinc-500">{m.email}</span>}
              </span>
            </span>
            {m.leaving && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{t("handover.leaving")}</span>}
            <span className="text-xs text-zinc-500">{t(m.employment === "primary" ? "org.employee" : m.employment === "secondary" ? "org.secondaryEmployee" : "org.customerMember")}</span>
            <span className="w-28 text-right text-xs text-zinc-600">{t(`org.roles.${m.role as "owner" | "admin" | "member"}`)}</span>
          </li>
        );
      })}
    </ul>
  );
}
