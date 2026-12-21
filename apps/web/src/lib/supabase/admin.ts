import "server-only";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@orbicase/shared";

/**
 * Supabase with the secret key (bypasses RLS). Only for what the user's own token cannot
 * do, such as creating a dormant account for an invitation. Never used for reading data
 * on a user's behalf. Returns null when the key is not configured.
 */
export function getAdminSupabase() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return null;
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
