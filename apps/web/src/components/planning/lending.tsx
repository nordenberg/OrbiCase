"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { mondayOf, todayIso } from "@orbicase/shared";
import { BarButton, Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  useEngagements, useFindCustomer, useLendingCustomers, usePlanningChange, usePlanningPeople,
  type CustomerLookup, type Engagement, type PlanningOrg,
} from "@/lib/queries";
import { CycleGrid, cycleMinutes, cycleValue, INPUT, type CycleValue } from "./cycle-grid";
import { CreateCustomerOrg, EngagementForm, EngagementRow, FoundCustomer, NEW_CUSTOMER } from "./engagements";

type Person = { user_id: string; name: string };

/**
 * Engagements from the lending side (0063): "Lending from Ecrucial AB" – an organization I am
 * admin of (its own people), or myself. One or more consultants at once, to a known customer or
 * one found by the contact person's address. The list is grouped by customer.
 * `fixedUser`: planning one person (an admin's view of a member) – only that person.
 */
export function LendingCard({ me, orgs, fixedUser, defaultLender }: { me: string; orgs: PlanningOrg[]; fixedUser?: string; defaultLender?: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const lenders = orgs.filter((o) => o.is_admin && o.has_planning && o.org_type === "business");
  const home = lenders.find((o) => o.is_home);
  const [pick, setPick] = useState<string | null | undefined>(undefined);
  // Default: my own (home) organization if I am its admin, else myself.
  const lender = pick !== undefined ? pick : (defaultLender ?? (fixedUser ? lenders[0]?.id : home?.id) ?? null);
  const people = usePlanningPeople(lender);
  const all: Person[] = lender
    ? (people.data ?? []).filter((p) => p.is_own).map((p) => ({ user_id: p.user_id, name: p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown")) }))
    : [{ user_id: me, name: t("common.you") }];
  const consultants = fixedUser ? all.filter((p) => p.user_id === fixedUser) : all;
  const ids = new Set(consultants.map((p) => p.user_id));
  const q = useEngagements(lender ? {} : { user: me });
  const rows = (q.data ?? []).filter((e) => ids.has(e.user_id) && e.org_id !== lender);
  const byCustomer = new Map<string, { name: string; rows: Engagement[] }>();
  for (const e of rows) {
    const g = byCustomer.get(e.org_id) ?? { name: e.org_name, rows: [] };
    g.rows.push(e);
    byCustomer.set(e.org_id, g);
  }
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const nameOf = (e: Engagement) => consultants.find((p) => p.user_id === e.user_id)?.name ?? e.user_name ?? "";

  return (
    <Card title={t("lending.title")}
      actions={!adding && consultants.length > 0 && <BarButton onClick={() => setAdding(true)}>{t("planning.newEngagement")}</BarButton>}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-zinc-600">{t("lending.from")}</span>
        {lenders.length > 0 && !fixedUser ? (
          <select value={lender ?? ""} onChange={(e) => { setPick(e.target.value || null); setAdding(false); }} className={INPUT}>
            {lenders.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            <option value="">{t("lending.myself")}</option>
          </select>
        ) : (
          <span className="font-medium">{lender ? lenders.find((o) => o.id === lender)?.name : t("lending.myself")}</span>
        )}
      </div>
      <p className="mt-1 text-xs text-zinc-500">{t("lending.help")}</p>
      {(q.isError || people.isError) && <p className="mt-2 text-sm text-red-600">{errorText(q.error ?? people.error)}</p>}
      {adding && (
        <LendingForm lender={lender} consultants={consultants} preselected={fixedUser ? [fixedUser] : consultants.length === 1 ? [consultants[0].user_id] : []}
          onDone={() => setAdding(false)} />
      )}
      {q.isSuccess && rows.length === 0 && !adding && <p className="mt-3 text-sm text-zinc-500">{t("planning.noEngagements")}</p>}
      {[...byCustomer.entries()].map(([org, g]) => (
        <div key={org} className="mt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-600">{g.name}</h3>
          <ul className="divide-y divide-zinc-200 text-sm">
            {g.rows.map((e) => (
              <li key={e.id} className="py-2">
                {editing === e.id
                  ? <EngagementForm engagement={e} user={e.user_id} org={e.org_id} onDone={() => setEditing(null)} />
                  : <EngagementRow e={e} who={nameOf(e)} onEdit={() => setEditing(e.id)} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Card>
  );
}

/** A new round: consultants, customer (known, or found by the contact), period and hours. */
function LendingForm({ lender, consultants, preselected, onDone }: {
  lender: string | null; consultants: Person[]; preselected: string[]; onDone: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const find = useFindCustomer();
  const customers = useLendingCustomers(lender).data ?? [];
  const today = todayIso();
  const [chosen, setChosen] = useState<string[]>(preselected);
  const [customerRaw, setCustomer] = useState<string | null>(null);
  const customer = customerRaw ?? customers[0]?.id ?? NEW_CUSTOMER;
  const isNew = customer === NEW_CUSTOMER;
  const [contact, setContact] = useState("");
  const [name, setName] = useState("");
  const [found, setFound] = useState<CustomerLookup | null>(null);
  const [adminContact, setAdminContact] = useState(false);
  const [starts, setStarts] = useState(today);
  const [ends, setEnds] = useState("");
  const [cycle, setCycle] = useState<CycleValue>(() => cycleValue(1, mondayOf(today), () => 0, format.decimal));
  const minutes = cycleMinutes(cycle);
  const reachable = Boolean(found?.org_id) && found?.kind !== "own_org" && found?.kind !== "unknown";
  const valid = chosen.length > 0 && minutes !== null && Boolean(starts) && (!ends || ends >= starts) && (isNew ? reachable : true);

  function lookUp() {
    if (!contact.trim() || chosen.length === 0) return;
    find.mutate({ user: chosen[0], email: contact.trim() }, { onSuccess: (r) => { setFound(r); setAdminContact(false); } });
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    change.mutate({
      op: "proposeEngagements", lender, users: chosen, org: isNew ? null : customer,
      email: contact.trim() || null, adminContact: isNew && adminContact, name: name.trim() || null,
      starts, ends: ends || null, weeks: cycle.weeks, week1Start: cycle.weeks > 1 ? cycle.week1 : mondayOf(starts), minutes: minutes!,
    }, { onSuccess: onDone });
  }

  return (
    <form onSubmit={save} className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm">
      <label className="mb-3 flex flex-col gap-0.5">
        <span className="text-xs text-zinc-500">{t("lending.name")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder={t("lending.namePlaceholder")}
          className={`${INPUT} max-w-sm`} />
      </label>
      {consultants.length > 1 && (
        // One dropdown per consultant: choosing in the last one adds a new empty row (works for large organizations).
        <fieldset>
          <legend className="text-xs text-zinc-500">{t("lending.consultants")}</legend>
          <div className="mt-1 space-y-1">
            {[...chosen, ""].map((id, i) => {
              const left = consultants.filter((p) => p.user_id === id || !chosen.includes(p.user_id));
              if (!id && left.length === 0) return null;
              return (
                <div key={id || "new"} className="flex items-center gap-2">
                  <select value={id} aria-label={t("lending.consultants")} className={`${INPUT} min-w-56`}
                    onChange={(e) => {
                      const v = e.target.value;
                      setChosen((c) => (id ? c.map((x, j) => (j === i ? v : x)).filter(Boolean) : v ? [...c, v] : c));
                    }}>
                    {!id && <option value="">{t("lending.chooseConsultant")}</option>}
                    {left.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                  </select>
                  {id && (
                    <button type="button" onClick={() => setChosen((c) => c.filter((x) => x !== id))}
                      aria-label={t("lending.removeConsultant")} title={t("lending.removeConsultant")}
                      className="rounded px-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800">✕</button>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{t("planning.customer")}</span>
          <select value={customer} onChange={(e) => { setCustomer(e.target.value); setFound(null); }} className={INPUT}>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            {customerRaw && customerRaw !== NEW_CUSTOMER && !customers.some((c) => c.id === customerRaw) && <option value={customerRaw}>…</option>}
            <option value={NEW_CUSTOMER}>{t("newCustomer.option")}</option>
          </select>
        </label>
        {/* One field: the contact person at the customer – it also finds a new customer. */}
        <label className="flex min-w-56 flex-1 flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{isNew ? t("newCustomer.contactEmail") : t("lending.contactOptional")}</span>
          <input type="email" value={contact} onChange={(e) => { setContact(e.target.value); setFound(null); }}
            onKeyDown={(e) => { if (isNew && e.key === "Enter") { e.preventDefault(); lookUp(); } }} className={INPUT} />
        </label>
        {isNew && (
          <BarButton type="button" onClick={lookUp} disabled={find.isPending || !contact.trim() || chosen.length === 0}>{t("newCustomer.find")}</BarButton>
        )}
      </div>
      {isNew && !found && <p className="mt-1 text-xs text-zinc-500">{t("newCustomer.help")}</p>}
      {find.isError && <p className="mt-2 text-red-600">{errorText(find.error)}</p>}
      {isNew && found && (found.kind === "unknown" ? (
        <div className="mt-2">
          <p className="text-zinc-700">{t("newCustomer.unknown")}</p>
          {found.can_create && found.employer_id
            ? <CreateCustomerOrg employer={found.employer_id} onCreated={(id) => { setCustomer(id); setFound(null); }} />
            : <p className="mt-1 text-xs text-zinc-500">{t("newCustomer.askAdmin")}</p>}
        </div>
      ) : (
        <>
          <FoundCustomer found={found} onCreated={() => undefined} />
          {reachable && found.kind !== "admin" && (
            <div className="mt-2 space-y-1">
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={!adminContact} onChange={() => setAdminContact(false)} />
                {t("lending.keepContact", { email: contact.trim() })}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={adminContact} onChange={() => setAdminContact(true)} />
                {t("lending.adminContact")}
              </label>
              <p className="text-xs text-zinc-500">{t("lending.adminAccepts")}</p>
            </div>
          )}
        </>
      ))}

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{t("planning.from")}</span>
          <input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{t("planning.to")}</span>
          <input type="date" value={ends} min={starts} onChange={(e) => setEnds(e.target.value)} className={INPUT} />
        </label>
      </div>
      <p className="mt-3 text-xs text-zinc-500">{chosen.length > 1 ? t("lending.sameForAll") : t("planning.hoursForCustomer")}</p>
      <div className="mt-1"><CycleGrid value={cycle} onChange={setCycle} /></div>
      {minutes === null && <p className="mt-2 text-red-600">{t("planning.invalidHours")}</p>}
      <div className="mt-3 flex items-center gap-2">
        <button type="submit" disabled={!valid || change.isPending}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-white hover:bg-zinc-700 disabled:opacity-50">
          {t("lending.propose")}
        </button>
        <BarButton onClick={onDone}>{t("planning.cancel")}</BarButton>
        {change.isError && <span className="text-red-600">{errorText(change.error)}</span>}
      </div>
    </form>
  );
}
