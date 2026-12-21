import { NextResponse, type NextRequest } from "next/server";

/**
 * Receives content-security-policy violation reports (hardening 2026-12-21) and writes them to the
 * server log. While the policy is Report-Only this is how we learn what it would block. Only the
 * fields we need are kept; the body is capped so the endpoint cannot be used to flood the log.
 */
export async function POST(request: NextRequest) {
  const text = (await request.text()).slice(0, 10_000);
  try {
    const body = JSON.parse(text) as { "csp-report"?: Record<string, unknown> };
    const r = body["csp-report"] ?? {};
    console.warn("[csp]", JSON.stringify({
      page: r["document-uri"], blocked: r["blocked-uri"], directive: r["violated-directive"] ?? r["effective-directive"],
      source: r["source-file"], line: r["line-number"],
    }));
  } catch {
    // Not a report – ignore.
  }
  return new NextResponse(null, { status: 204 });
}
