"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { resolveLocale } from "@orbicase/shared";
import { browserLanguages, I18nProvider, setLocale, takePendingChoice } from "@/lib/i18n";
import { useLiveInbox } from "@/lib/live";
import { useMe, useMyLocale, useSaveLocale } from "@/lib/queries";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <LocaleSync />
        <LiveInbox />
        {children}
      </I18nProvider>
    </QueryClientProvider>
  );
}

/**
 * Once signed in: own choice → organization's default → browser (resolveLocale).
 * A language picked on the login page is saved as the user's choice after sign-in.
 */
function LocaleSync() {
  const me = useMe().data;
  const mine = useMyLocale(me).data;
  const save = useSaveLocale(me);
  useEffect(() => {
    if (!mine) return;
    const pending = takePendingChoice();
    if (pending && pending !== mine.chosen) {
      save.mutate(pending); // updates `mine`, which brings us back here
      return;
    }
    setLocale(resolveLocale({ chosen: mine.chosen, orgDefault: mine.orgDefault, browser: browserLanguages() }));
    // Only when the saved values change, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine]);
  return null;
}

/** The inbox stays up to date on every page while signed in. */
function LiveInbox() {
  useLiveInbox(useMe().data);
  return null;
}
