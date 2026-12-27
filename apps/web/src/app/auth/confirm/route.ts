import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The link in the sign-in email leads here. Two formats occur depending on the
 * email template in Supabase: ?code=… (default) or ?token_hash=…&type=…
 * ?next= returns to a page of the app (only a local path), e.g. Settings after an address change.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const nextParam = searchParams.get("next") ?? "";
  const next = /^\/[A-Za-z0-9/_-]*$/.test(nextParam) && !nextParam.startsWith("//") ? nextParam : "/inbox";

  const supabase = await getServerSupabase();
  let ok = false;

  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type) {
    ok = !(await supabase.auth.verifyOtp({ type, token_hash: tokenHash })).error;
  }

  return NextResponse.redirect(new URL(ok ? next : "/login?error=link", origin));
}
