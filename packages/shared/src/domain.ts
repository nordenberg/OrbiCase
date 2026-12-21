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
