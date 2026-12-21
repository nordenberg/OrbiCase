"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@orbicase/shared";

let client: ReturnType<typeof createBrowserClient<Database>> | undefined;

/** Supabase client in the browser. Talks to the database directly with the user's session; RLS decides what is visible. */
export function getSupabase() {
  client ??= createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
  return client;
}
