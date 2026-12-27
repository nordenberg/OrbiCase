import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { OrgView } from "./org-view";

export default function OrgPage() {
  return (
    <>
      <AppHeader />
      <Suspense fallback={<p className="mx-auto max-w-4xl px-4 py-6 text-sm text-zinc-500">…</p>}>
        <OrgView />
      </Suspense>
    </>
  );
}
