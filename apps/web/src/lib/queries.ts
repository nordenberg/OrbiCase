"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InboxItem } from "@orbicase/shared";
import { getSupabase } from "./supabase/client";

export const inboxKey = ["inbox"] as const;
export const caseKey = (id: string) => ["case", id] as const;

/** Inkorgen: läser bara user_inbox_items (JOIN-fritt, avsnitt 3.A). */
export function useInbox() {
  return useQuery({
    queryKey: inboxKey,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("user_inbox_items")
        .select("*")
        .eq("inbox_state", "inbox")
        .order("last_activity_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data;
    },
  });
}

/** Rubrik + Enter → nytt ärende. Raden syns direkt (optimistiskt) och ersätts när databasen svarat. */
export function useCreateCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      // Inget INSERT … RETURNING: klienten väljer id och läser sedan (se policyn på cases).
      const { error } = await getSupabase().from("cases").insert({ id, title });
      if (error) throw error;
    },
    onMutate: async ({ id, title }) => {
      await qc.cancelQueries({ queryKey: inboxKey });
      const previous = qc.getQueryData<InboxItem[]>(inboxKey);
      const optimistic: InboxItem = {
        user_id: "", case_origin: "", case_id: id, identity_id: null, identity_type: "personal",
        my_role: "owner", owner_org_id: "", org_name: null, case_title: title, case_kind: "case",
        case_status: "open", parent_case_id: null, assignee_id: null, due_date: null, priority: null,
        nearest_project_id: null, project_path: null, subtree_total: 0, subtree_done: 0,
        subtree_waiting: 0, subtree_overdue: 0, subtree_next_due: null, my_remaining_minutes: 0,
        last_message_preview: null, inbox_state: "inbox", is_unread: false, snoozed_until: null,
        last_activity_at: new Date().toISOString(),
      };
      qc.setQueryData<InboxItem[]>(inboxKey, (old) => [optimistic, ...(old ?? [])]);
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(inboxKey, ctx.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: inboxKey }),
  });
}

/** Ändra min status för en rad (E = klar, läst/oläst). Gäller bara mig. */
export function useUpdateInboxItem() {
  const qc = useQueryClient();
  return useMutation({
    // case_origin kan utelämnas för ärenden i det här systemet (case_id är ett uuid).
    mutationFn: async (v: { case_origin?: string; case_id: string; inbox_state?: "inbox" | "done"; is_unread?: boolean }) => {
      const { case_origin, case_id, ...patch } = v;
      let q = getSupabase().from("user_inbox_items").update(patch).eq("case_id", case_id);
      if (case_origin) q = q.eq("case_origin", case_origin);
      const { error } = await q;
      if (error) throw error;
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: inboxKey });
      const previous = qc.getQueryData<InboxItem[]>(inboxKey);
      qc.setQueryData<InboxItem[]>(inboxKey, (old) =>
        (old ?? [])
          .map((r) => (r.case_id === v.case_id ? { ...r, ...v } : r))
          .filter((r) => r.inbox_state === "inbox"),
      );
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(inboxKey, ctx.previous);
    },
  });
}

export function useCase(id: string) {
  return useQuery({
    queryKey: caseKey(id),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("cases").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}
