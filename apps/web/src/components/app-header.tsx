"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";

export function AppHeader() {
  const router = useRouter();
  async function signOut() {
    await getSupabase().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <header className="border-b border-zinc-200 bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href="/inbox" className="font-semibold">OrbiCase</Link>
        <button onClick={signOut} className="text-sm text-zinc-500 hover:text-zinc-900">
          Logga ut
        </button>
      </div>
    </header>
  );
}
