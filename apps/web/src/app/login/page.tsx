"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { getSupabase } from "@/lib/supabase/client";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-semibold">Logga in</h1>
        <p className="mt-1 text-sm text-zinc-500">Vi skickar en inloggningslänk till din e-post.</p>
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}

function LoginForm() {
  const linkError = useSearchParams().get("fel") === "lank";
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    const { error } = await getSupabase().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
    });
    if (error) {
      setState("error");
      setMessage(
        error.status === 429
          ? "För många försök just nu. Vänta en stund och försök igen."
          : `Det gick inte att skicka länken: ${error.message}`,
      );
    } else {
      setState("sent");
    }
  }

  if (state === "sent") {
    return (
      <p className="mt-6 rounded-lg bg-green-50 p-4 text-sm text-green-800">
        Kolla din e-post (<strong>{email}</strong>) och klicka på länken. Öppna den i samma webbläsare.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-3">
      {linkError && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Länken fungerade inte (den kan ha gått ut). Begär en ny.
        </p>
      )}
      <label className="block text-sm font-medium" htmlFor="email">E-post</label>
      <input
        id="email"
        type="email"
        required
        autoFocus
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="w-full rounded-lg border border-zinc-300 px-3 py-2 outline-none focus:border-zinc-900"
      />
      <button
        type="submit"
        disabled={state === "sending"}
        className="w-full rounded-lg bg-zinc-900 px-3 py-2 font-medium text-white disabled:opacity-50"
      >
        {state === "sending" ? "Skickar…" : "Skicka inloggningslänk"}
      </button>
      {state === "error" && <p className="text-sm text-red-600">{message}</p>}
    </form>
  );
}
