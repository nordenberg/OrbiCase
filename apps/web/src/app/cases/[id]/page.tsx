import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { CaseView } from "./case-view";

export default function CasePage() {
  return (
    <>
      <AppHeader />
      <Suspense fallback={<p className="mx-auto max-w-4xl px-4 py-6 text-sm text-zinc-500">Hämtar…</p>}>
        <CaseView />
      </Suspense>
    </>
  );
}
