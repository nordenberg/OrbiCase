"use client";

import { Fragment, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { addDays, mondayOf, parseHours, todayIso } from "@orbicase/shared";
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

type Row = { user: string; starts: string; ends: string; cycle: CycleValue; more: boolean };

/**
 * A new engagement (0065): name, customer and contact person once; then one row per consultant
 * with their own period and hours. Choosing in the empty last row adds a consultant (with the
 * previous row's period and hours as a start). A week's hours sit inline; "More weeks" opens
 * the full cycle for that row.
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
    ? { ...from, user, more: false }
    : { user, starts: today, ends: "", cycle: cycleValue(1, mondayOf(today), () => 0, format.decimal), more: false };
  const [rows, setRows] = useState<Row[]>(() => preselected.map((u) => blank(u)));
  const [name, setName] = useState("");
  const [customerRaw, setCustomer] = useState<string | null>(null);
  const customer = customerRaw ?? customers[0]?.id ?? NEW_CUSTOMER;
  const isNew = customer === NEW_CUSTOMER;
  const [contact, setContact] = useState("");
  const [found, setFound] = useState<CustomerLookup | null>(null);
  const [adminContact, setAdminContact] = useState(false);
  const weekdays = Array.from({ length: 7 }, (_, d) => format.weekday(addDays("2026-01-05", d)));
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
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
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

      {/* One row per consultant: own period and hours. */}
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="text-left text-xs text-zinc-500">
              <th className="pb-1 pr-2 font-normal">{t("lending.consultant")}</th>
              <th className="pb-1 pr-2 font-normal">{t("planning.from")}</th>
              <th className="pb-1 pr-2 font-normal">{t("planning.to")}</th>
              {weekdays.map((d) => <th key={d} className="pb-1 text-center font-normal">{d}</th>)}
              <th className="pb-1 pl-2 text-right font-normal">{t("lending.perWeekShort")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const left = consultants.filter((p) => p.user_id === r.user || !rows.some((x) => x.user === p.user_id));
              const perWeek = (cycleMinutes(r.cycle) ?? []).reduce((s, m) => s + m, 0) / r.cycle.weeks;
              return (
                <Fragment key={r.user}>
                  <tr className="align-middle">
                    <td className="py-0.5 pr-2">
                      {single ? <span className="font-medium">{consultants[0].name}</span> : (
                        <select value={r.user} onChange={(e) => setRow(i, { user: e.target.value })} aria-label={t("lending.consultant")} className={`${INPUT} w-44`}>
                          {left.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                        </select>
                      )}
                    </td>
                    <td className="py-0.5 pr-2"><input type="date" value={r.starts} onChange={(e) => setRow(i, { starts: e.target.value })} aria-label={t("planning.from")} className={INPUT} /></td>
                    <td className="py-0.5 pr-2"><input type="date" value={r.ends} min={r.starts} onChange={(e) => setRow(i, { ends: e.target.value })} aria-label={t("planning.to")} className={INPUT} /></td>
                    {r.cycle.weeks === 1 && !r.more ? r.cycle.cells[0].map((v, d) => (
                      <td key={d} className="px-0.5 py-0.5">
                        <input value={v} inputMode="decimal" aria-label={weekdays[d]}
                          onChange={(e) => setRow(i, { cycle: { ...r.cycle, cells: r.cycle.cells.map((row, w) => (w === 0 ? row.map((x, j) => (j === d ? e.target.value : x)) : row)) } })}
                          className={`w-10 rounded border px-1 py-0.5 text-right ${parseHours(v) === null ? "border-red-400 bg-red-50" : "border-zinc-300"}`} />
                      </td>
                    )) : (
                      <td colSpan={7} className="px-1 text-xs text-zinc-500">{t("planning.weeksOption", { count: r.cycle.weeks })}</td>
                    )}
                    <td className="whitespace-nowrap py-0.5 pl-2 text-right tabular-nums text-zinc-600">{t("case.hoursValue", { hours: format.hours(Math.round(perWeek)) })}</td>
                    <td className="whitespace-nowrap py-0.5 pl-2">
                      <button type="button" onClick={() => setRow(i, { more: !r.more })} title={t("lending.moreWeeksHint")}
                        className="rounded px-1.5 text-xs text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800">{r.more ? t("lending.lessWeeks") : t("lending.moreWeeks")}</button>
                      {!single && (
                        <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label={t("lending.removeConsultant")}
                          title={t("lending.removeConsultant")} className="rounded px-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800">✕</button>
                      )}
                    </td>
                  </tr>
                  {r.more && (
                    <tr><td colSpan={12} className="pb-2 pl-2"><CycleGrid value={r.cycle} onChange={(c) => setRow(i, { cycle: c })} /></td></tr>
                  )}
                </Fragment>
              );
            })}
            {!single && consultants.some((p) => !rows.some((r) => r.user === p.user_id)) && (
              <tr>
                <td className="py-0.5 pr-2">
                  <select value="" aria-label={t("lending.consultant")} className={`${INPUT} w-44`}
                    onChange={(e) => e.target.value && setRows((rs) => [...rs, blank(e.target.value, rs[rs.length - 1])])}>
                    <option value="">{t("lending.chooseConsultant")}</option>
                    {consultants.filter((p) => !rows.some((r) => r.user === p.user_id)).map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                  </select>
                </td>
                <td colSpan={11} />
              </tr>
            )}
          </tbody>
        </table>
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

