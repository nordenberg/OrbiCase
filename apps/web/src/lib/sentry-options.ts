import type { ErrorEvent } from "@sentry/nextjs";

/**
 * Error reporting (hardening 2026-12-21), shared by browser, server and edge.
 * Cases can be sensitive, so we send as little as possible:
 *  - no session replay (never added), no personal data (sendDefaultPii: false),
 *  - no cookies, headers, request bodies or IP address,
 *  - the user only as an id – never a name or email.
 * The account is in Sentry's EU region (ingest.de.sentry.io). Without a DSN nothing is sent.
 */
export const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  environment: process.env.NODE_ENV,
  sendDefaultPii: false,
  // A sample of requests for speed measurements in production; none in development.
  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 0,
  beforeSend(event: ErrorEvent) {
    if (event.request) {
      delete event.request.cookies;
      delete event.request.headers;
      delete event.request.data;
      delete event.request.query_string;
    }
    if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
    return event;
  },
};

/** Where the browser sends reports – allowed in the content security policy (src/proxy.ts). */
export function sentryOrigin(): string | null {
  try {
    return process.env.NEXT_PUBLIC_SENTRY_DSN ? new URL(process.env.NEXT_PUBLIC_SENTRY_DSN).origin : null;
  } catch {
    return null;
  }
}
