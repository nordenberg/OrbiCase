// Domänbegrepp som delas av webb, app och worker (CLAUDE.md avsnitt 9).
import type { Database } from "./database";

type PublicTables = Database["public"]["Tables"];

export type CaseRow = PublicTables["cases"]["Row"];
export type InboxItem = PublicTables["user_inbox_items"]["Row"];

export const CASE_STATUSES = ["open", "waiting", "resolved", "closed"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const ACCESS_MODES = ["inherit", "org", "owners"] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

export type CaseKind = "case" | "project";
export type Priority = 1 | 2 | 3;

/** Etiketter i UI (svenska i UI, engelska i kod). Projekt visar egna etiketter (3.C). */
export function statusLabel(status: string, kind: string = "case"): string {
  const labels: Record<string, string> =
    kind === "project"
      ? { open: "Aktiv", waiting: "Pausad", resolved: "Klar", closed: "Avslutad" }
      : { open: "Öppen", waiting: "Väntar", resolved: "Löst", closed: "Stängd" };
  return labels[status] ?? status;
}

export const CASE_TITLE_MAX = 500;

/** Rubrik som skrivs i "rubrik + Enter": trimma och validera som databasen gör. */
export function normalizeCaseTitle(input: string): string | null {
  const t = input.trim();
  return t.length >= 1 && t.length <= CASE_TITLE_MAX ? t : null;
}

// ----------------------------------------------------------------------------
// Inkorgens två vyer (3.A, beslut 2026-12-21) – samma rader, olika ordning.
// ----------------------------------------------------------------------------
export type InboxView = "list" | "project";

const byActivity = (a: { last_activity_at: string }, b: { last_activity_at: string }) =>
  b.last_activity_at.localeCompare(a.last_activity_at);

/** Listvyn: platt, senaste aktivitet först. */
export function inboxList(rows: InboxItem[]): InboxItem[] {
  return [...rows].sort(byActivity);
}

/**
 * En nod i projektvyns träd. Huvudärendet (projektet) är roten; varje nivå
 * under dras in ett steg. row = min inkorgsrad för ärendet; saknas den är noden
 * en mellanrubrik (jag är inte själv med på den nivån) och visas utan länk.
 */
export type InboxNode = {
  id: string;
  title: string | null;
  row: InboxItem | null;
  children: InboxNode[];
  /** Senaste aktivitet i noden eller under den – styr sorteringen. */
  lastActivityAt: string;
};

/** Projektvyn: ett träd per huvudärende. Grupper och syskon sorteras på senaste aktivitet. */
export function inboxProjectTree(rows: InboxItem[]): InboxNode[] {
  const nodes = new Map<string, InboxNode>();
  const roots: InboxNode[] = [];
  const node = (id: string, title: string | null, parent: InboxNode | null): InboxNode => {
    let n = nodes.get(id);
    if (!n) {
      n = { id, title, row: null, children: [], lastActivityAt: "" };
      nodes.set(id, n);
      (parent ? parent.children : roots).push(n);
    }
    return n;
  };

  for (const row of rows) {
    const ids = row.path_ids ?? [];
    const titles = row.path_titles ?? [];
    let parent: InboxNode | null = null;
    // Kedjan från huvudärendet ned till föräldern (mellanrubriker om jag saknar rad där).
    ids.forEach((id, i) => {
      parent = node(id, i === 0 ? (row.root_title ?? titles[0] ?? null) : (titles[i] ?? null), parent);
    });
    const n = node(row.case_id, row.case_title, parent);
    n.row = row;
    n.title = row.case_title ?? n.title;
  }

  const finish = (n: InboxNode): string => {
    const own = n.row?.last_activity_at ?? "";
    const sub = n.children.map(finish);
    n.children.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    n.lastActivityAt = [own, ...sub].reduce((a, b) => (b > a ? b : a), "");
    return n.lastActivityAt;
  };
  roots.forEach(finish);
  return roots.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

/** Raderna i den ordning de visas i projektvyn (för J/K). Mellanrubriker hoppas över. */
export function flattenInboxTree(nodes: InboxNode[]): InboxItem[] {
  return nodes.flatMap((n) => [...(n.row ? [n.row] : []), ...flattenInboxTree(n.children)]);
}

// ----------------------------------------------------------------------------
// Underträd i ärendevyn: alla underärenden jag har åtkomst till, som ett träd.
// ----------------------------------------------------------------------------
export type TreeCase = { id: string; parent_case_id: string | null; ancestor_ids: string[]; created_at: string };
export type TreeNode<T extends TreeCase> = { item: T; children: TreeNode<T>[] };

/**
 * Bygger trädet under rootId. Saknar jag åtkomst till ett ärende i mitten
 * hängs dess underärenden på närmaste ärende ovanför som jag ser.
 */
export function buildCaseTree<T extends TreeCase>(rootId: string, items: T[]): TreeNode<T>[] {
  const nodes = new Map(items.map((i) => [i.id, { item: i, children: [] as TreeNode<T>[] }]));
  const top: TreeNode<T>[] = [];
  const sorted = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const i of sorted) {
    const node = nodes.get(i.id)!;
    const parentId = [...i.ancestor_ids].reverse().find((a) => a === rootId || nodes.has(a));
    if (!parentId || parentId === rootId) top.push(node);
    else nodes.get(parentId)!.children.push(node);
  }
  return top;
}

// ----------------------------------------------------------------------------
// Tråden: ämnen med svar (3.B, beslut 2026-12-21). En nivå; senaste aktivitet överst.
// ----------------------------------------------------------------------------
export type ThreadEvent = {
  id: string;
  parent_event_id: string | null;
  event_type: string;
  created_at: string;
};
export type ThreadTopicState = {
  topic_event_id: string;
  reply_count: number;
  last_activity_at: string;
  resolved_at: string | null;
  converted_case_id: string | null;
};
export type ThreadItem<E extends ThreadEvent, T extends ThreadTopicState> =
  | { kind: "topic"; event: E; replies: E[]; state: T | null; activityAt: string }
  | { kind: "event"; event: E; activityAt: string };

const TOPIC_TYPES = ["message", "email_in"];

/**
 * Ordnar händelserna: ämnen (med svar och ämneshändelser äldst först under sig)
 * och övriga händelser på toppnivå (t.ex. statusändringar). Senaste aktivitet överst.
 */
export function buildThread<E extends ThreadEvent, T extends ThreadTopicState>(
  events: E[],
  topics: T[],
): ThreadItem<E, T>[] {
  const state = new Map(topics.map((t) => [t.topic_event_id, t]));
  const replies = new Map<string, E[]>();
  for (const e of events) {
    if (e.parent_event_id) {
      const list = replies.get(e.parent_event_id) ?? [];
      list.push(e);
      replies.set(e.parent_event_id, list);
    }
  }
  const items: ThreadItem<E, T>[] = [];
  for (const e of events) {
    if (e.parent_event_id) continue;
    if (TOPIC_TYPES.includes(e.event_type)) {
      const r = (replies.get(e.id) ?? []).sort((a, b) => a.created_at.localeCompare(b.created_at));
      const s = state.get(e.id) ?? null;
      // Bara inlägg och svar styr ordningen – inte löst/öppnat/omgjort.
      const last = r.filter((x) => TOPIC_TYPES.includes(x.event_type)).at(-1)?.created_at ?? e.created_at;
      const activityAt = s && s.last_activity_at > last ? s.last_activity_at : last;
      items.push({ kind: "topic", event: e, replies: r, state: s, activityAt });
    } else {
      items.push({ kind: "event", event: e, activityAt: e.created_at });
    }
  }
  return items.sort((a, b) => b.activityAt.localeCompare(a.activityAt));
}

/** Förslag på rubrik när ett ämne görs om till underärende: första raden, max 120 tecken. */
export function topicTitleSuggestion(text: string | null): string {
  const first = (text ?? "").split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  return first.length > 120 ? `${first.slice(0, 117)}…` : first;
}
