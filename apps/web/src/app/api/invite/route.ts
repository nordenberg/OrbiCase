import { NextResponse, type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Invite someone to a case (decision 2026-12-21). Permission and validation are checked by
 * the database with the user's own token (invite_to_case). Only when the address has no
 * account – which the database says only to the case's owner – is a dormant account created
 * with the secret key, and the invitation is made again. No email is sent yet (Postmark).
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { caseId?: string; email?: string; role?: string } | null;
  if (!body?.caseId || !body.email || !body.role) return fail("invalid", 400);

  const supabase = await getServerSupabase();
  // Every attempt counts, also those that fail (guessing addresses, dormant accounts): 30 per hour.
  const limit = await supabase.rpc("note_invite_attempt");
  if (limit.error) return fail(limit.error.message, limit.error.message === "rate_limited" ? 429 : 400);
  const invite = () =>
    supabase.rpc("invite_to_case", { p_case: body.caseId!, p_email: body.email!, p_role: body.role! });

  let { data, error } = await invite();
  let created = false;

  if (error?.message === "invitee_has_no_account") {
    const admin = getAdminSupabase();
    if (!admin) return fail("invite_needs_setup", 503);
    const res = await admin.auth.admin.createUser({ email: body.email.trim().toLowerCase(), email_confirm: false });
    // Someone may have created the account in the meantime – then just try again.
    if (res.error && res.error.code !== "email_exists") return fail("generic", 500, res.error.message);
    created = !res.error;
    ({ data, error } = await invite());
  }

  if (error) return fail(error.message, error.code === "42501" ? 403 : 400, undefined, error.code);
  return NextResponse.json({ userId: data, created });
}

function fail(message: string, status: number, detail?: string, code?: string) {
  return NextResponse.json({ message: detail ? `${message}: ${detail}` : message, code }, { status });
}
