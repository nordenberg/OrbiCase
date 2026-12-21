"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@orbicase/shared";

let client: ReturnType<typeof createBrowserClient<Database>> | undefined;

/** Supabase-klient i webbläsaren. Pratar direkt med databasen med användarens inloggning; RLS avgör vad som syns. */
export function getSupabase() {
  client ??= createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
  return client;
}
