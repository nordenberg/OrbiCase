"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Trans, useTranslation } from "react-i18next";
import { getSupabase } from "@/lib/supabase/client";
import { LanguagePicker } from "@/components/app-header";
import { Logo } from "@/components/logo";
import { useErrorText } from "@/lib/i18n";

export default function LoginPage() {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <Logo tone="light" />
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="flex items-baseline justify-between">
          <h1 className="text-xl font-semibold">{t("login.title")}</h1>
          <span className="text-sm"><LanguagePicker /></span>
        </div>
        <p className="mt-1 text-sm text-zinc-500">{t("login.intro")}</p>
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}

function LoginForm() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const params = useSearchParams();
  const linkError = params.get("error") === "link";
  // Back to an invitation link after signing in (proxy.ts); only a local path.
  const nextParam = params.get("next") ?? "";
  const next = /^\/[A-Za-z0-9/_-]*$/.test(nextParam) && !nextParam.startsWith("//") ? nextParam : "";
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    const { error } = await getSupabase().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm${next ? `?next=${encodeURIComponent(next)}` : ""}` },
    });
    if (error) {
      setState("error");
      setMessage(
        error.status === 429 ? t("login.tooMany") : t("login.sendFailed", { detail: errorText(error) }),
      );
    } else {
      setState("sent");
    }
  }

  if (state === "sent") {
    return (
      <p className="mt-6 rounded-lg bg-green-50 p-4 text-sm text-green-800">
        <Trans i18nKey="login.sent" values={{ email }} components={{ b: <strong /> }} />
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-3">
      {linkError && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("login.linkError")}</p>
      )}
      <label className="block text-sm font-medium" htmlFor="email">{t("login.email")}</label>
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
        {state === "sending" ? t("login.sending") : t("login.send")}
      </button>
      {state === "error" && <p className="text-sm text-red-600">{message}</p>}
    </form>
  );
}
