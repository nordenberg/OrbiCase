"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { isLocale } from "@orbicase/shared";
import { I18nProvider, setLocale, useLocale } from "@/lib/i18n";
import { useMe, useSavedLocale } from "@/lib/queries";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <LocaleSync />
        {children}
      </I18nProvider>
    </QueryClientProvider>
  );
}

/** A language saved on the user (e.g. chosen on another device) wins over the browser's. */
function LocaleSync() {
  const me = useMe().data;
  const saved = useSavedLocale(me).data;
  const current = useLocale();
  useEffect(() => {
    if (isLocale(saved) && saved !== current) setLocale(saved);
    // Only when the saved value arrives, not on every local switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);
  return null;
}
