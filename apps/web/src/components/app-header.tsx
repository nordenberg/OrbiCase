"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";
import { useOpenReportCount } from "@/lib/queries";

export function AppHeader() {
  const router = useRouter();
  const reportCount = useOpenReportCount().data ?? 0;
  async function signOut() {
    await getSupabase().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <header className="border-b border-zinc-200 bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href="/inbox" className="font-semibold">OrbiCase</Link>
        <div className="flex items-center gap-4 text-sm">
          {reportCount > 0 && (
            <Link href="/reports" className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-800 hover:bg-amber-200">
              Anmälningar ({reportCount})
            </Link>
          )}
          <button onClick={signOut} className="text-zinc-500 hover:text-zinc-900">
            Logga ut
          </button>
        </div>
      </div>
    </header>
  );
}
