"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui";
import { useErrorText } from "@/lib/i18n";
import { useAddressChange, useChangeLoginEmail, useMyAddresses, useMyCompanies } from "@/lib/queries";

/**
 * My addresses (3.I, 0050): which company each belongs to (or private), the login address, and a
 * reminder to log in with a private address – a work address goes when one leaves the company.
 */
export function AddressesCard({ me }: { me: string | null | undefined }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const addresses = useMyAddresses(me).data ?? [];
  const companies = useMyCompanies(me).data ?? [];
  const change = useAddressChange(me);
  const login = addresses.find((a) => a.is_login);
  const needsPrivate = Boolean(login?.org_id) && !addresses.some((a) => !a.org_id);

  return (
    <Card title={t("addresses.title")} className="mt-4">
      <div className="space-y-3 text-sm">
        <p className="text-zinc-500">{t("addresses.help")}</p>
        {needsPrivate && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800 ring-1 ring-amber-200">{t("addresses.addPrivate")}</p>}
        <ul className="divide-y divide-zinc-100">
          {addresses.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-1 truncate">{a.email}</span>
              {a.is_login && <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-white">{t("addresses.login")}</span>}
              <select value={a.org_id ?? ""} aria-label={t("addresses.belongsTo", { email: a.email })}
                onChange={(e) => change.mutate({ kind: "org", id: a.id, org: e.target.value || null })}
                className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs">
                <option value="">{t("addresses.private")}</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {!a.is_login && (
                <button type="button" onClick={() => { if (window.confirm(t("addresses.removeConfirm", { email: a.email }))) change.mutate({ kind: "remove", id: a.id }); }}
                  className="text-xs text-zinc-400 hover:text-red-700">{t("addresses.remove")}</button>
              )}
            </li>
          ))}
        </ul>
        {change.isError && <p className="text-xs text-red-600">{errorText(change.error)}</p>}
        <ChangeLogin current={login?.email} />
      </div>
    </Card>
  );
}

function ChangeLogin({ current }: { current: string | undefined }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const change = useChangeLoginEmail();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    if (!address || address === current) return;
    change.mutate(address, { onSuccess: () => { setSent(address); setEmail(""); } });
  };
  return (
    <form onSubmit={submit} className="space-y-2 border-t border-zinc-200 pt-3">
      <p className="text-xs text-zinc-500">{t("addresses.changeLoginHelp")}</p>
      <div className="flex items-center gap-2">
        <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setSent(null); }}
          placeholder={t("addresses.newLogin")} aria-label={t("addresses.newLogin")}
          className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 text-sm" />
        <button type="submit" disabled={!email.trim() || change.isPending}
          className="rounded-md bg-zinc-800 px-3 py-1 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
          {t("addresses.changeLogin")}
        </button>
      </div>
      {sent && <p className="text-xs text-emerald-700">{t("addresses.sent", { email: sent })}</p>}
      {change.isError && <p className="text-xs text-red-600">{errorText(change.error)}</p>}
    </form>
  );
}
