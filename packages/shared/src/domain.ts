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
// Inkorgen grupperas per huvudärende (3.A, beslut 2026-12-21)
// ----------------------------------------------------------------------------
export type InboxGroup = {
  rootId: string;
  rootTitle: string | null;
  /** Min rad för själva huvudärendet – saknas om jag bara är med i underärenden. */
  rootRow: InboxItem | null;
  /** Mina rader för underärenden, senaste aktivitet först. */
  children: InboxItem[];
  lastActivityAt: string;
};

/** Grupperar inkorgsrader per huvudärende. Grupperna sorteras på senaste aktivitet bland sina rader. */
export function groupInbox(rows: InboxItem[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const row of rows) {
    const rootId = row.root_case_id ?? row.case_id;
    let g = groups.get(rootId);
    if (!g) {
      g = { rootId, rootTitle: row.root_title, rootRow: null, children: [], lastActivityAt: row.last_activity_at };
      groups.set(rootId, g);
    }
    if (row.case_id === rootId) {
      g.rootRow = row;
      g.rootTitle = row.case_title ?? g.rootTitle;
    } else {
      g.children.push(row);
    }
    if (row.last_activity_at > g.lastActivityAt) g.lastActivityAt = row.last_activity_at;
  }
  const byActivity = (a: { last_activity_at: string }, b: { last_activity_at: string }) =>
    b.last_activity_at.localeCompare(a.last_activity_at);
  for (const g of groups.values()) g.children.sort(byActivity);
  return [...groups.values()].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

/** Raderna i den ordning de visas (för J/K). */
export function flattenInboxGroups(groups: InboxGroup[]): InboxItem[] {
  return groups.flatMap((g) => (g.rootRow ? [g.rootRow, ...g.children] : g.children));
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
