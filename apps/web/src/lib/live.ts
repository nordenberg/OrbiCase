"use client";

import { useEffect, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { caseChannel, livePart, userChannel, LIVE_PARTS, type LivePart, type LiveTransport } from "@orbicase/shared";
import { refreshPlanning } from "./queries";
import { getSupabase } from "./supabase/client";

/** LiveTransport over Supabase Realtime Broadcast, private channels (who may listen: migration 0027). */
function supabaseLive(): LiveTransport {
  return {
    subscribe(channel, { onChange, onResync }) {
      const supabase = getSupabase();
      let stopped = false;
      let joinedBefore = false;
      let ch: ReturnType<typeof supabase.channel> | null = null;
      // The token must be on the socket before a private channel joins.
      void supabase.realtime.setAuth().then(() => {
        if (stopped) return;
        ch = supabase
          .channel(channel, { config: { private: true } })
          .on("broadcast", { event: "changed" }, ({ payload }) => {
            const part = livePart(payload);
            if (part) onChange(part);
          })
          .subscribe((status) => {
            if (status !== "SUBSCRIBED") return;
            if (joinedBefore) onResync(); // back after a break: something may have been missed
            joinedBefore = true;
          });
      });
      return () => {
        stopped = true;
        if (ch) void supabase.removeChannel(ch);
      };
    },
  };
}

let transport: LiveTransport | undefined;
const live = () => (transport ??= supabaseLive());

/** Which cached queries each part of a case covers (keys from lib/queries.ts). */
function invalidateCasePart(qc: QueryClient, caseId: string, part: LivePart) {
  const keys: Record<LivePart, (readonly unknown[])[]> = {
    case: [["case", caseId], ["breadcrumb", caseId], ["canContribute", caseId]],
    thread: [["events", caseId], ["revisions"], ["myReports", caseId]],
    people: [["people", caseId], ["canContribute", caseId]],
    files: [["files", caseId]],
    subcases: [["subcases", caseId]],
    inbox: [],
  };
  for (const queryKey of keys[part]) void qc.invalidateQueries({ queryKey });
}

/**
 * Collects the parts that changed and refetches them together a moment later, so a burst of
 * nudges (or my own change coming back) costs one refetch per part.
 */
function useLiveChannel(channel: string | null, apply: (parts: Set<LivePart>) => void) {
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });
  useEffect(() => {
    if (!channel) return;
    const pending = new Set<LivePart>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const queue = (parts: readonly LivePart[]) => {
      for (const p of parts) pending.add(p);
      timer ??= setTimeout(() => {
        timer = null;
        const parts = new Set(pending);
        pending.clear();
        applyRef.current(parts);
      }, 300);
    };
    const stop = live().subscribe(channel, {
      onChange: (part) => queue([part]),
      onResync: () => queue(LIVE_PARTS),
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [channel]);
}

/** Keeps an open case up to date. onThread: something new in the thread (e.g. to mark it read again). */
export function useLiveCase(caseId: string, onThread?: () => void) {
  const qc = useQueryClient();
  useLiveChannel(caseChannel(caseId), (parts) => {
    for (const part of parts) invalidateCasePart(qc, caseId, part);
    if (parts.has("thread")) onThread?.();
  });
}

/** Keeps the inbox up to date, on every page while signed in. */
export function useLiveInbox(userId: string | null | undefined) {
  const qc = useQueryClient();
  useLiveChannel(userId ? userChannel(userId) : null, (parts) => {
    if (parts.has("inbox")) {
      void qc.invalidateQueries({ queryKey: ["inbox"] });
      refreshPlanning(qc, "lazy"); // deadlines and time left may have changed – planning may lag
    }
  });
}
