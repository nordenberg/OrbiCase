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
import { CycleControls, cycleMinutes, CycleTable, cycleValue, INPUT, type CycleValue } from "./cycle-grid";
import { CreateCustomerOrg, EngagementForm, EngagementRow, FoundCustomer, NEW_CUSTOMER } from "./engagements";

type Person = { user_id: string; name: string };

/** A customer outside the system (a customer organization someone manages, 0056) gets a star: "Iustum*". */
export const customerName = (name: string, managed: boolean) => (managed ? `${name}*` : name);

/**
 * Engagements from the lending side (0063): "Lending from Ecrucial AB" – an organization I am
 * admin of (its own people), or myself. One or more consultants at once, to a known customer or
 * one found by the contact person's address. The list is grouped by customer.
 * `fixedUser`: planning one person (an admin's view of a member) – only that person.
 */
export function LendingCard({ me, orgs, fixedUser, defaultLender, fixedLender = false, myself = false }: {
  me: string; orgs: PlanningOrg[]; fixedUser?: string; defaultLender?: string;
  /** In the team planning: the organization is the page's, no choice. */
  fixedLender?: boolean;
  /** On my own planning: "My engagements" – only me, made for myself. */
  myself?: boolean;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const lenders = orgs.filter((o) => o.is_admin && o.has_planning && o.org_type === "business");
  const home = lenders.find((o) => o.is_home);
  const [pick, setPick] = useState<string | null | undefined>(undefined);
  // Default: my own (home) organization if I am its admin, else myself.
  const lender = myself ? null : pick !== undefined ? pick : (defaultLender ?? (fixedUser ? lenders[0]?.id : home?.id) ?? null);
  const people = usePlanningPeople(lender);
  const all: Person[] = lender
    ? (people.data ?? []).filter((p) => p.is_own).map((p) => ({ user_id: p.user_id, name: p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown")) }))
    // On "My engagements" all the time is mine: no name at all.
    : [{ user_id: me, name: myself ? "" : t("common.you") }];
  const consultants = fixedUser ? all.filter((p) => p.user_id === fixedUser) : all;
  const ids = new Set(consultants.map((p) => p.user_id));
  const q = useEngagements(lender ? {} : { user: me });
  const rows = (q.data ?? []).filter((e) => ids.has(e.user_id) && e.org_id !== lender);
  const managed = new Set((useLendingCustomers(lender).data ?? []).filter((c) => c.managed).map((c) => c.id));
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
    <Card title={myself ? t("lending.myTitle") : t("lending.title")}
      actions={!adding && consultants.length > 0 && <BarButton onClick={() => setAdding(true)}>{t("planning.newEngagement")}</BarButton>}>
      <div className={`flex flex-wrap items-center gap-2 text-sm ${fixedLender || myself ? "hidden" : ""}`}>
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
      <p className={`${fixedLender || myself ? "" : "mt-1"} text-xs text-zinc-500`}>{myself ? t("lending.myHelp") : t("lending.help")}</p>
      {(q.isError || people.isError) && <p className="mt-2 text-sm text-red-600">{errorText(q.error ?? people.error)}</p>}
      {adding && (
        <LendingForm lender={lender} consultants={consultants} preselected={fixedUser ? [fixedUser] : consultants.length === 1 ? [consultants[0].user_id] : []}
          onDone={() => setAdding(false)} />
      )}
      {q.isSuccess && rows.length === 0 && !adding && <p className="mt-3 text-sm text-zinc-500">{t("planning.noEngagements")}</p>}
      {/* On My engagements the customer is on the engagement's own line, with its status – no heading, no gap. */}
      {myself && rows.length > 0 && (
        <ul className="mt-2 divide-y divide-zinc-200 text-sm">
          {rows.map((e) => (
            <li key={e.id} className="py-2">
              {editing === e.id
                ? <EngagementForm engagement={e} user={e.user_id} org={e.org_id} onDone={() => setEditing(null)} />
                : <EngagementRow e={e} who={customerName(e.org_name, managed.has(e.org_id))} onEdit={() => setEditing(e.id)} />}
            </li>
          ))}
        </ul>
      )}
      {!myself && [...byCustomer.entries()].map(([org, g]) => (
        <div key={org} className="mt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-600">{customerName(g.name, managed.has(org))}</h3>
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
      {[...byCustomer.keys()].some((o) => managed.has(o)) && <p className="mt-3 text-xs text-zinc-500">{t("lending.starLegend")}</p>}
    </Card>
  );
}

type Row = { user: string; starts: string; ends: string; cycle: CycleValue };

/**
 * A new engagement (0065): name, customer and contact person once; then one row per consultant
 * with their own period, cycle and hours – every consultant alike. Choosing in the empty last
 * dropdown adds a consultant (with the previous one's period and hours as a start).
 */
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
  const blank = (user: string, from?: Row): Row => from
    ? { ...from, user }
    : { user, starts: today, ends: "", cycle: cycleValue(1, mondayOf(today), () => 0, format.decimal) };
  const [rows, setRows] = useState<Row[]>(() => preselected.map((u) => blank(u)));
  const [name, setName] = useState("");
  const [customerRaw, setCustomer] = useState<string | null>(null);
  const customer = customerRaw ?? customers[0]?.id ?? NEW_CUSTOMER;
  const isNew = customer === NEW_CUSTOMER;
  const [contact, setContact] = useState("");
  const [found, setFound] = useState<CustomerLookup | null>(null);
  const [adminContact, setAdminContact] = useState(false);
  const rowOk = (r: Row) => cycleMinutes(r.cycle) !== null && Boolean(r.starts) && (!r.ends || r.ends >= r.starts);
  const reachable = Boolean(found?.org_id) && found?.kind !== "own_org" && found?.kind !== "unknown";
  const valid = rows.length > 0 && rows.every(rowOk) && (isNew ? reachable : true);
  const single = consultants.length === 1;
  const setRow = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));

  function lookUp() {
    const user = rows[0]?.user ?? consultants[0]?.user_id;
    if (!contact.trim() || !user) return;
    find.mutate({ user, email: contact.trim() }, { onSuccess: (r) => { setFound(r); setAdminContact(false); } });
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    change.mutate({
      op: "proposeEngagements", lender, org: isNew ? null : customer, name: name.trim() || null,
      email: contact.trim() || null, adminContact: isNew && adminContact,
      rows: rows.map((r) => ({
        user: r.user, starts: r.starts, ends: r.ends || null, weeks: r.cycle.weeks,
        week1_start: r.cycle.weeks > 1 ? r.cycle.week1 : mondayOf(r.starts), minutes: cycleMinutes(r.cycle)!,
      })),
    }, { onSuccess: onDone });
  }

  const label = "flex flex-col gap-0.5";
  const cap = "text-xs text-zinc-500";
  return (
    <form onSubmit={save} className="mt-3 space-y-3 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm">
      {/* The engagement: name, customer, contact person – once for everyone. */}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className={label}>
          <span className={cap}>{t("lending.name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder={t("lending.namePlaceholder")} className={INPUT} />
        </label>
        <label className={label}>
          <span className={cap}>{t("planning.customer")}</span>
          <select value={customer} onChange={(e) => { setCustomer(e.target.value); setFound(null); }} className={INPUT}>
            {customers.map((c) => <option key={c.id} value={c.id}>{customerName(c.name, c.managed)}</option>)}
            {customerRaw && customerRaw !== NEW_CUSTOMER && !customers.some((c) => c.id === customerRaw) && <option value={customerRaw}>…</option>}
            <option value={NEW_CUSTOMER}>{t("newCustomer.option")}</option>
          </select>
        </label>
        {/* One field: the contact person at the customer – it also finds a new customer. */}
        <label className={`${label} sm:col-span-2`}>
          <span className={cap}>{isNew ? t("newCustomer.contactEmail") : t("lending.contactOptional")}</span>
          <span className="flex gap-2">
            <input type="email" value={contact} onChange={(e) => { setContact(e.target.value); setFound(null); }}
              onKeyDown={(e) => { if (isNew && e.key === "Enter") { e.preventDefault(); lookUp(); } }} className={`${INPUT} min-w-0 flex-1`} />
            {isNew && <BarButton type="button" onClick={lookUp} disabled={find.isPending || !contact.trim()}>{t("newCustomer.find")}</BarButton>}
          </span>
        </label>
      </div>
      {isNew && !found && <p className={cap}>{t("newCustomer.help")}</p>}
      {find.isError && <p className="text-red-600">{errorText(find.error)}</p>}
      {isNew && found && (found.kind === "unknown" ? (
        <div>
          <p className="text-zinc-700">{t("newCustomer.unknown")}</p>
          {found.can_create && found.employer_id
            ? <CreateCustomerOrg employer={found.employer_id} onCreated={(id) => { setCustomer(id); setFound(null); }} />
            : <p className={`mt-1 ${cap}`}>{t("newCustomer.askAdmin")}</p>}
        </div>
      ) : (
        <div>
          <FoundCustomer found={found} onCreated={() => undefined} />
          {reachable && found.kind !== "admin" && (
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={!adminContact} onChange={() => setAdminContact(false)} />
                {t("lending.keepContact", { email: contact.trim() })}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={adminContact} onChange={() => setAdminContact(true)} />
                {t("lending.adminContact")}
              </label>
            </div>
          )}
          {reachable && <p className={`mt-1 ${cap}`}>{t("lending.adminAccepts")}</p>}
        </div>
      ))}

      {/* One block per consultant, all alike: consultant, from, to and cycle on a line, the week's hours under. */}
      <div className="space-y-2">
        {rows.map((r, i) => {
          const left = consultants.filter((p) => p.user_id === r.user || !rows.some((x) => x.user === p.user_id));
          return (
            <div key={r.user} className="rounded-md border border-zinc-200 bg-white p-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {single ? (consultants[0].name && <span className="font-medium">{consultants[0].name}</span>) : (
                  <select value={r.user} onChange={(e) => setRow(i, { user: e.target.value })} aria-label={t("lending.consultant")} className={`${INPUT} w-44 font-medium`}>
                    {left.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                  </select>
                )}
                <label className="flex items-center gap-2">
                  {t("planning.from")}
                  <input type="date" value={r.starts} onChange={(e) => setRow(i, { starts: e.target.value })} className={INPUT} />
                </label>
                <label className="flex items-center gap-2">
                  {t("planning.to")}
                  <input type="date" value={r.ends} min={r.starts} onChange={(e) => setRow(i, { ends: e.target.value })} className={INPUT} />
                </label>
                <CycleControls value={r.cycle} onChange={(c) => setRow(i, { cycle: c })} />
                {!single && (
                  <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label={t("lending.removeConsultant")}
                    title={t("lending.removeConsultant")} className="ml-auto rounded px-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800">✕</button>
                )}
              </div>
              <div className="mt-2"><CycleTable value={r.cycle} onChange={(c) => setRow(i, { cycle: c })} /></div>
            </div>
          );
        })}
        {!single && consultants.some((p) => !rows.some((r) => r.user === p.user_id)) && (
          <select value="" aria-label={t("lending.consultant")} className={`${INPUT} w-44`}
            onChange={(e) => e.target.value && setRows((rs) => [...rs, blank(e.target.value, rs[rs.length - 1])])}>
            <option value="">{t("lending.chooseConsultant")}</option>
            {consultants.filter((p) => !rows.some((r) => r.user === p.user_id)).map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
          </select>
        )}
      </div>
      {rows.some((r) => !rowOk(r)) && <p className="text-red-600">{t("planning.invalidHours")}</p>}

      <div className="flex items-center gap-2">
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

