// Domain concepts shared by web, app and worker (CLAUDE.md section 9).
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

/** Translation key for a status label. Projects have their own labels (3.C). */
export function statusKey(status: string, kind: string = "case") {
  const s = (CASE_STATUSES as readonly string[]).includes(status) ? (status as CaseStatus) : "open";
  return kind === "project" ? (`status.project.${s}` as const) : (`status.case.${s}` as const);
}

export const CASE_TITLE_MAX = 500;

/** A title typed as "title + Enter": trim and validate like the database does. */
export function normalizeCaseTitle(input: string): string | null {
  const t = input.trim();
  return t.length >= 1 && t.length <= CASE_TITLE_MAX ? t : null;
}

// ----------------------------------------------------------------------------
// The inbox's two views (3.A, decision 2026-12-21) – same rows, different order.
// ----------------------------------------------------------------------------
export type InboxView = "list" | "project";
/** How the inbox is sorted: nearest deadline (default) or latest activity. Chosen by clicking the column. */
export type InboxSort = "due" | "activity";

/**
 * Inbox order (decision 2026-12-21): nearest deadline first, cases without a deadline last;
 * the same deadline → latest activity first. Dates are ISO strings (YYYY-MM-DD), so they compare as text.
 */
export function compareDue(aDue: string | null, aActivity: string, bDue: string | null, bActivity: string) {
  if (aDue !== bDue) {
    if (!aDue) return 1;
    if (!bDue) return -1;
    return aDue.localeCompare(bDue);
  }
  return bActivity.localeCompare(aActivity);
}

/** The list view: flat, nearest deadline first (or latest activity first). */
export function inboxList(rows: InboxItem[], sort: InboxSort = "due"): InboxItem[] {
  return [...rows].sort((a, b) =>
    sort === "activity"
      ? b.last_activity_at.localeCompare(a.last_activity_at)
      : compareDue(a.due_date, a.last_activity_at, b.due_date, b.last_activity_at));
}

/** Today as YYYY-MM-DD in the browser's time zone (to mark overdue deadlines). */
export function todayIso(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * A node in the project view's tree. The root case (the project) is the root; each
 * level below is indented one step. row = my inbox row for the case; without one the
 * node is an intermediate heading (I am not part of that level) shown without a link.
 */
export type InboxNode = {
  id: string;
  title: string | null;
  row: InboxItem | null;
  children: InboxNode[];
  /** Latest activity in the node or below it. */
  lastActivityAt: string;
  /** Nearest deadline in the node or below it – drives the sorting (null: none). */
  nextDue: string | null;
};

/** The project view: one tree per root case. Groups and siblings sort by the nearest deadline in them (or latest activity). */
export function inboxProjectTree(rows: InboxItem[], sort: InboxSort = "due"): InboxNode[] {
  const nodes = new Map<string, InboxNode>();
  const roots: InboxNode[] = [];
  const node = (id: string, title: string | null, parent: InboxNode | null): InboxNode => {
    let n = nodes.get(id);
    if (!n) {
      n = { id, title, row: null, children: [], lastActivityAt: "", nextDue: null };
      nodes.set(id, n);
      (parent ? parent.children : roots).push(n);
    }
    return n;
  };

  for (const row of rows) {
    const ids = row.path_ids ?? [];
    const titles = row.path_titles ?? [];
    let parent: InboxNode | null = null;
    // The chain from the root case down to the parent (intermediate headings where I have no row).
    ids.forEach((id, i) => {
      parent = node(id, i === 0 ? (row.root_title ?? titles[0] ?? null) : (titles[i] ?? null), parent);
    });
    const n = node(row.case_id, row.case_title, parent);
    n.row = row;
    n.title = row.case_title ?? n.title;
  }

  const byDue = (a: InboxNode, b: InboxNode) =>
    sort === "activity"
      ? b.lastActivityAt.localeCompare(a.lastActivityAt)
      : compareDue(a.nextDue, a.lastActivityAt, b.nextDue, b.lastActivityAt);
  const finish = (n: InboxNode) => {
    n.children.forEach(finish);
    n.children.sort(byDue);
    n.lastActivityAt = [n.row?.last_activity_at ?? "", ...n.children.map((c) => c.lastActivityAt)]
      .reduce((a, b) => (b > a ? b : a), "");
    n.nextDue = [n.row?.due_date ?? null, ...n.children.map((c) => c.nextDue)]
      .reduce<string | null>((a, b) => (b && (!a || b < a) ? b : a), null);
  };
  roots.forEach(finish);
  return roots.sort(byDue);
}

/** The rows in the order shown in the project view (for J/K). Intermediate headings are skipped. */
export function flattenInboxTree(nodes: InboxNode[]): InboxItem[] {
  return nodes.flatMap((n) => [...(n.row ? [n.row] : []), ...flattenInboxTree(n.children)]);
}

// ----------------------------------------------------------------------------
// Subtree in the case view: all subcases I have access to, as a tree.
// ----------------------------------------------------------------------------
export type TreeCase = { id: string; parent_case_id: string | null; ancestor_ids: string[]; created_at: string };
export type TreeNode<T extends TreeCase> = { item: T; children: TreeNode<T>[] };

/**
 * Builds the tree under rootId. If I lack access to a case in the middle, its
 * subcases hang on the nearest case above that I can see.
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
// The thread: topics with replies (3.B, decision 2026-12-21). One level; latest activity on top.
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
 * Orders the events: topics (with replies and topic events oldest first beneath them)
 * and other top-level events (e.g. status changes). Latest activity on top.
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
      // Only posts and replies drive the order – not resolved/reopened/converted.
      const last = r.filter((x) => TOPIC_TYPES.includes(x.event_type)).at(-1)?.created_at ?? e.created_at;
      const activityAt = s && s.last_activity_at > last ? s.last_activity_at : last;
      items.push({ kind: "topic", event: e, replies: r, state: s, activityAt });
    } else {
      items.push({ kind: "event", event: e, activityAt: e.created_at });
    }
  }
  return items.sort((a, b) => b.activityAt.localeCompare(a.activityAt));
}

/** Suggested title when a topic becomes a subcase: the first line, max 120 characters. */
export function topicTitleSuggestion(text: string | null): string {
  const first = (text ?? "").split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  return first.length > 120 ? `${first.slice(0, 117)}…` : first;
}

// ---------------------------------------------------------------------------
// Remaining time (decision 2026-12-21): stored in minutes, shown and entered in hours
// (half hours allowed). Defaults when a case gets an assignee are set by the database
// (0016: today + 2 working days, 2 hours).
// ---------------------------------------------------------------------------
export const PRIORITIES = [1, 2, 3] as const;

/** "1,5" or "1.5" hours → 90 minutes; empty → null; invalid → undefined. */
export function hoursToMinutes(input: string): number | null | undefined {
  const s = input.trim().replace(",", ".");
  if (s === "") return null;
  const h = Number(s);
  if (!Number.isFinite(h) || h < 0 || h > 10000) return undefined;
  return Math.round(h * 2) * 30;
}

export function minutesToHours(minutes: number | null | undefined): string {
  if (minutes == null) return "";
  return String(Math.round((minutes / 60) * 10) / 10);
}

/** The plans (section 1). */
export const PLAN_TIERS = ["free", "personal_plus", "team_starter", "growth", "scale", "enterprise"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];
/**
 * List prices in kronor per month (section 1): per user for the company plans, per account for
 * Personal Plus. Enterprise starts at 49 (101–500 users). An agreed price (org_billing, 0040)
 * replaces it for one organization.
 */
export const LIST_PRICE_SEK: Record<PlanTier, number> = {
  free: 0, personal_plus: 49, team_starter: 0, growth: 119, scale: 79, enterprise: 49,
};
