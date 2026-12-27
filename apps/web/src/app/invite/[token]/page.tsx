import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { InviteView } from "./invite-view";

export default function InvitePage() {
  return (
    <>
      <AppHeader />
      <Suspense fallback={<p className="mx-auto max-w-4xl px-4 py-6 text-sm text-zinc-500">…</p>}>
        <InviteView />
      </Suspense>
    </>
  );
}
