import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/lib/sentry-options";

// Error reporting on the server and in the proxy (lib/sentry-options.ts).
export function register() {
  Sentry.init(sentryOptions);
}

// Errors while rendering a page or in a route handler.
export const onRequestError = Sentry.captureRequestError;
