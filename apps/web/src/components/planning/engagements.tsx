"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { addDays, mondayOf, todayIso } from "@orbicase/shared";
import { BarButton, Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useCreateManagedOrg, useEngagements, useFindCustomer, usePlanningChange, type CustomerLookup, type Engagement } from "@/lib/queries";
import { CycleGrid, cycleMinutes, cycleValue, INPUT, type CycleValue } from "./cycle-grid";

/**
 * Engagements (0031): part of a person's time reserved for a customer. Shown for one person (the
 * person's side: one row per customer) or for one person at one customer (the customer's side).
 * `customers` = organizations a new engagement can be with (the person's own list); `proposeFor`
 * = the customer proposing to this person.
 */
export function EngagementsCard({ user, org, customers, proposeFor }: {
  user: string;
  org?: string | null;
  customers?: { id: string; name: string }[];
  proposeFor?: { user: string; org: string };
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const q = useEngagements({ user, org });
  const [editing, setEditing] = useState<Engagement | "new" | null>(null);
  // The person's side can always start with a new customer (0061); the customer proposes to this person.
  const canAdd = Boolean(proposeFor) || Boolean(customers);

  return (
    <Card
      title={t("planning.engagements")}
      actions={canAdd && editing === null && (
        <BarButton onClick={() => setEditing("new")}>{proposeFor ? t("planning.proposeEngagement") : t("planning.newEngagement")}</BarButton>
      )}
    >
      <p className="text-sm text-zinc-500">{t("planning.engagementsHelp")}</p>
      {q.isError && <p className="mt-2 text-sm text-red-600">{errorText(q.error)}</p>}
      {editing === "new" && (
        <EngagementForm
          user={proposeFor?.user ?? user}
          org={proposeFor?.org ?? null}
          customers={proposeFor ? undefined : customers}
          onDone={() => setEditing(null)}
        />
      )}
      <ul className="mt-3 divide-y divide-zinc-200 text-sm">
        {q.isSuccess && q.data.length === 0 && editing !== "new" && <li className="py-2 text-zinc-500">{t("planning.noEngagements")}</li>}
        {q.data?.map((e) => (
          <li key={e.id} className="py-2">
            {editing !== "new" && editing?.id === e.id
              ? <EngagementForm engagement={e} user={e.user_id} org={e.org_id} onDone={() => setEditing(null)} />
              : <EngagementRow e={e} who={org ? e.user_name ?? "" : e.org_name} onEdit={() => setEditing(e)} />}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function EngagementRow({ e, who, onEdit }: { e: Engagement; who: string; onEdit: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const perWeek = e.minutes.reduce((s, m) => s + m, 0) / e.weeks;
  const days = e.weeks === 1
    ? e.minutes.map((m, d) => (m ? `${format.weekday(addDays("2026-01-05", d))} ${format.hours(m)}` : null)).filter(Boolean).join(" · ")
    : "";

  function remove() {
    if (e.accepted_at && !window.confirm(t("planning.confirmRemove"))) return;
    change.mutate({ op: "removeEngagement", id: e.id });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{who}</span>
        <EngagementStatus e={e} />
      </div>
      <div className="mt-0.5 text-xs text-zinc-600">
        <span className="tabular-nums">{format.date(e.starts_on)} – {e.ends_on ? format.date(e.ends_on) : t("planning.untilFurther")}</span>
        <span className="ml-2">{t("planning.perWeek", { hours: format.hours(Math.round(perWeek)) })}</span>
        {days && <span className="ml-2 text-zinc-500">({days})</span>}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {e.can_accept && (
          <button disabled={change.isPending} onClick={() => change.mutate({ op: "acceptEngagement", id: e.id })}
            className="rounded-md bg-zinc-900 px-2.5 py-1 text-xs text-white hover:bg-zinc-700 disabled:opacity-50">
            {t("planning.accept")}
          </button>
        )}
        <BarButton onClick={onEdit}>{t("planning.edit")}</BarButton>
        <BarButton onClick={remove} disabled={change.isPending}>
          {e.can_accept ? t("planning.decline") : t("planning.remove")}
        </BarButton>
      </div>
      {change.isError && <p className="mt-1 text-xs text-red-600">{errorText(change.error)}</p>}
    </div>
  );
}

export function EngagementStatus({ e }: { e: Engagement }) {
  const { t } = useTranslation();
  const [style, text] = e.accepted_at
    ? ["bg-emerald-50 text-emerald-800 ring-emerald-200", t("planning.statusActive")]
    : e.can_accept
      ? ["bg-amber-50 text-amber-900 ring-amber-200", t("planning.statusWaitingYou")]
      : ["bg-zinc-100 text-zinc-700 ring-zinc-200", t("planning.statusWaitingOther")];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${style}`}>{text}</span>;
}

export function EngagementForm({ engagement, user, org, customers, byEmail = false, onDone }: {
  engagement?: Engagement;
  user: string | null;
  org: string | null;
  customers?: { id: string; name: string }[];
  /** The customer's admin proposing to a consultant by email address (0056). */
  byEmail?: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const change = usePlanningChange();
  const today = todayIso();
  const [customer, setCustomer] = useState(org ?? customers?.[0]?.id ?? (customers ? NEW_CUSTOMER : ""));
  const isNew = customer === NEW_CUSTOMER;
  const [contact, setContact] = useState("");
  const [found, setFound] = useState<CustomerLookup | null>(null);
  const reachable = Boolean(found?.org_id) && found?.kind !== "own_org" && found?.kind !== "unknown";
  const [starts, setStarts] = useState(engagement?.starts_on ?? today);
  const [ends, setEnds] = useState(engagement?.ends_on ?? "");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [cycle, setCycle] = useState<CycleValue>(() => engagement
    ? cycleValue(engagement.weeks, engagement.week1_start, (w, d) => engagement.minutes[w * 7 + d] ?? 0, format.decimal)
    : cycleValue(1, mondayOf(today), () => 0, format.decimal));
  const minutes = cycleMinutes(cycle);
  const valid = minutes !== null && Boolean(customer) && Boolean(starts) && (!ends || ends >= starts) && (!byEmail || email.trim() !== "")
    && (!isNew || reachable);

  function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    if (byEmail) {
      change.mutate({
        op: "proposeByEmail", org: customer, email: email.trim(), starts, ends: ends || null, weeks: cycle.weeks,
        week1Start: cycle.weeks > 1 ? cycle.week1 : mondayOf(starts), minutes: minutes!,
      }, { onSuccess: onDone });
      return;
    }
    if (isNew) {
      change.mutate({
        op: "proposeToCustomer", user: user!, email: contact.trim(), starts, ends: ends || null, weeks: cycle.weeks,
        week1Start: cycle.weeks > 1 ? cycle.week1 : mondayOf(starts), minutes: minutes!,
        address: address.trim() ? address.trim() : undefined,
      }, { onSuccess: onDone });
      return;
    }
    change.mutate({
      op: "saveEngagement",
      id: engagement?.id ?? null,
      user: engagement ? null : user,
      org: engagement ? null : customer,
      starts,
      ends: ends || null,
      weeks: cycle.weeks,
      week1Start: cycle.weeks > 1 ? cycle.week1 : mondayOf(starts),
      minutes: minutes!,
      address: !engagement && address.trim() ? address.trim() : undefined,
    }, { onSuccess: onDone });
  }

  return (
    <form onSubmit={save} className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 p-3">
      <div className="flex flex-wrap items-end gap-2 text-sm">
        {byEmail && (
          <label className="flex min-w-56 flex-1 flex-col gap-0.5">
            <span className="text-xs text-zinc-500">{t("planning.consultantEmail")}</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
          </label>
        )}
        {customers && !engagement && (
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-zinc-500">{t("planning.customer")}</span>
            <select value={customer} onChange={(e) => setCustomer(e.target.value)} className={INPUT}>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {!customers.some((c) => c.id === customer) && customer !== NEW_CUSTOMER && <option value={customer}>…</option>}
              <option value={NEW_CUSTOMER}>{t("newCustomer.option")}</option>
            </select>
          </label>
        )}
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{t("planning.from")}</span>
          <input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{t("planning.to")}</span>
          <input type="date" value={ends} min={starts} onChange={(e) => setEnds(e.target.value)} className={INPUT}
            placeholder={t("planning.untilFurther")} />
        </label>
      </div>
      {isNew && user && (
        <NewCustomer user={user} email={contact} onEmail={setContact} found={found} onFound={setFound}
          onCreated={(id) => { setCustomer(id); setFound(null); }} />
      )}
      {!byEmail && !engagement && (
        <label className="mt-2 flex flex-col gap-0.5 text-sm">
          <span className="text-xs text-zinc-500">{t("planning.addressAtCustomer")}</span>
          <input type="email" value={address} onChange={(e) => setAddress(e.target.value)} className={`${INPUT} max-w-sm`}
            placeholder={t("planning.addressAtCustomerHint")} />
        </label>
      )}
      <p className="mt-3 text-xs text-zinc-500">{t("planning.hoursForCustomer")}</p>
      <div className="mt-1"><CycleGrid value={cycle} onChange={setCycle} /></div>
      {minutes === null && <p className="mt-2 text-sm text-red-600">{t("planning.invalidHours")}</p>}
      {engagement && <p className="mt-2 text-xs text-zinc-500">{t("planning.changeNeedsOk")}</p>}
      <div className="mt-3 flex items-center gap-2">
        <button type="submit" disabled={!valid || change.isPending}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700 disabled:opacity-50">
          {t("planning.saveEngagement")}
        </button>
        <BarButton onClick={onDone}>{t("planning.cancel")}</BarButton>
        {change.isError && <span className="text-sm text-red-600">{errorText(change.error)}</span>}
      </div>
    </form>
  );
}

/** On the organization page: propose an engagement to a consultant by email (0056). */
export function ProposeEngagementCard({ org }: { org: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Card title={t("planning.proposeTitle")}
      actions={!open && <BarButton onClick={() => setOpen(true)}>{t("planning.proposeEngagement")}</BarButton>}>
      <p className="text-sm text-zinc-500">{t("planning.proposeHelp")}</p>
      {open && <EngagementForm user={null} org={org} byEmail onDone={() => setOpen(false)} />}
    </Card>
  );
}

const NEW_CUSTOMER = "__new";

/**
 * "New customer…" in the engagement form (0061): the contact person's address at the customer
 * says where the proposal goes – the organization is never searched for by name. Unknown: the
 * employer's admin may create a customer organization for it (one outside the system).
 */
function NewCustomer({ user, email, onEmail, found, onFound, onCreated }: {
  user: string;
  email: string;
  onEmail: (v: string) => void;
  found: CustomerLookup | null;
  onFound: (r: CustomerLookup | null) => void;
  onCreated: (org: string) => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const find = useFindCustomer();
  function lookUp() {
    if (!email.trim()) return;
    find.mutate({ user, email: email.trim() }, { onSuccess: (r) => onFound(r) });
  }
  return (
    <div className="mt-2 rounded-md border border-zinc-200 bg-white p-3 text-sm">
      <p className="text-xs text-zinc-500">{t("newCustomer.help")}</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex min-w-56 flex-1 flex-col gap-0.5">
          <span className="text-xs text-zinc-500">{t("newCustomer.contactEmail")}</span>
          <input type="email" value={email} onChange={(e) => { onEmail(e.target.value); onFound(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lookUp(); } }} className={INPUT} />
        </label>
        <BarButton type="button" onClick={lookUp} disabled={find.isPending || !email.trim()}>{t("newCustomer.find")}</BarButton>
      </div>
      {find.isError && <p className="mt-2 text-red-600">{errorText(find.error)}</p>}
      {found && <FoundCustomer found={found} onCreated={onCreated} />}
    </div>
  );
}

function FoundCustomer({ found, onCreated }: { found: CustomerLookup; onCreated: (org: string) => void }) {
  const { t } = useTranslation();
  const org = found.org_name ?? "";
  const name = found.contact_name ?? "";
  if (found.kind === "admin") return <p className="mt-2 text-emerald-800">{t("newCustomer.toAdmin", { org, name })}</p>;
  if (found.kind === "member") return <p className="mt-2 text-emerald-800">{t("newCustomer.toMember", { org, name })}</p>;
  if (found.kind === "domain") return <p className="mt-2 text-emerald-800">{t("newCustomer.byDomain", { org })}</p>;
  if (found.kind === "own_org") return <p className="mt-2 text-red-600">{t("newCustomer.ownOrg")}</p>;
  return (
    <div className="mt-2">
      <p className="text-zinc-700">{t("newCustomer.unknown")}</p>
      {found.can_create && found.employer_id
        ? <CreateCustomerOrg employer={found.employer_id} onCreated={onCreated} />
        : <p className="mt-1 text-xs text-zinc-500">{t("newCustomer.askAdmin")}</p>}
    </div>
  );
}

function CreateCustomerOrg({ employer, onCreated }: { employer: string; onCreated: (org: string) => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const create = useCreateManagedOrg(employer);
  const [name, setName] = useState("");
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <label className="flex min-w-56 flex-1 flex-col gap-0.5">
        <span className="text-xs text-zinc-500">{t("newCustomer.orgName")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} className={INPUT} />
      </label>
      <BarButton type="button" disabled={create.isPending || !name.trim()}
        onClick={() => create.mutate(name.trim(), { onSuccess: (id) => onCreated(id) })}>
        {t("newCustomer.create")}
      </BarButton>
      {create.isError && <p className="w-full text-red-600">{errorText(create.error)}</p>}
    </div>
  );
}
