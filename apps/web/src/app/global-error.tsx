"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { useTranslation } from "react-i18next";
import { I18nProvider } from "@/lib/i18n";

/** The last safety net: an error the page could not handle. Reported to Sentry, then a way back. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="sv">
      <body className="flex min-h-screen items-center justify-center bg-zinc-200 p-6 font-sans text-zinc-900">
        <I18nProvider>
          <Crashed />
        </I18nProvider>
      </body>
    </html>
  );
}

function Crashed() {
  const { t } = useTranslation();
  return (
    <div className="max-w-sm rounded-xl border border-zinc-300 bg-white p-8 text-center shadow-sm">
      <p className="font-semibold">{t("errors.crashed")}</p>
      <p className="mt-1 text-sm text-zinc-500">{t("errors.crashedHelp")}</p>
      <button onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white">
        {t("common.reload")}
      </button>
    </div>
  );
}
