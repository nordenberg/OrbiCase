import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { sentryOrigin } from "@/lib/sentry-options";

// Pages reachable without signing in.
const PUBLIC_PATHS = ["/login", "/auth/", "/api/csp-report"];

/**
 * Content security policy (hardening 2026-12-21): only our own scripts, and Next.js' inline ones
 * with this request's nonce; data only from ourselves and Supabase; never inside another site's frame.
 * Sent as Report-Only first: violations are reported to /api/csp-report and nothing is blocked.
 * Switch to enforcing (CSP_ENFORCE) once a period of normal use reports nothing.
 */
function contentSecurityPolicy(nonce: string) {
  const dev = process.env.NODE_ENV !== "production";
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const realtime = supabase.replace(/^http/, "ws");
  const sentry = sentryOrigin() ?? "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${supabase}`,
    "font-src 'self'",
    `connect-src 'self' ${supabase} ${realtime} ${sentry}${dev ? " ws://localhost:* ws://127.0.0.1:*" : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "report-uri /api/csp-report",
  ].join("; ");
}

/**
 * Runs before every page: refreshes the session (cookies) and sends signed-out
 * users to /login. Access to data is still decided by RLS in the database.
 */
export async function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce);
  // Next.js reads the nonce from the request header and puts it on its own scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("content-security-policy", csp);
  const next = () => {
    // Cookies refreshed by Supabase below are written into request.headers – pass them on.
    requestHeaders.set("cookie", request.headers.get("cookie") ?? "");
    return NextResponse.next({ request: { headers: requestHeaders } });
  };
  const withCsp = (res: NextResponse) => {
    res.headers.set(process.env.CSP_ENFORCE === "1" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", csp);
    return res;
  };
  let response = next();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet, headers) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          response = next();
          for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
          for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
        },
      },
    },
  );

  // getClaims validates the token (does not just read the cookie).
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p));

  if (!signedIn && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // An invitation link comes back to itself after signing in.
    url.search = path.startsWith("/invite/") ? `?next=${encodeURIComponent(path)}` : "";
    return withCsp(NextResponse.redirect(url));
  }
  if (signedIn && path === "/login") {
    const url = request.nextUrl.clone();
    const nextPath = request.nextUrl.searchParams.get("next") ?? "";
    url.pathname = nextPath.startsWith("/invite/") && /^\/[A-Za-z0-9/_-]*$/.test(nextPath) ? nextPath : "/inbox";
    url.search = "";
    return withCsp(NextResponse.redirect(url));
  }
  return withCsp(response);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
