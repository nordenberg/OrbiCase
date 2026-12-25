"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { canSearch, excerpt, highlight, searchTerms } from "@orbicase/shared";
import { AppHeader } from "@/components/app-header";
import { Card, DueDate, PAGE, StatusBadge } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useSearch } from "@/lib/queries";

/** Search (0029): cases and posts I can open. The query lives in the address (?q=), so results can be linked and go back. */
export default function SearchPage() {
  return (
    <>
      <AppHeader search={false} />
      <Suspense fallback={null}>
        <SearchView />
      </Suspense>
    </>
  );
}

function SearchView() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const input = useRef<HTMLInputElement>(null);

  // Search a moment after typing stops; the address follows (replace: no history entry per letter).
  const [debounced, setDebounced] = useState(q);
  useEffect(() => {
    const id = setTimeout(() => {
      setDebounced(q);
      const url = q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : "/search";
      router.replace(url, { scroll: false });
    }, 250);
    return () => clearTimeout(id);
  }, [q, router]);
  useEffect(() => input.current?.focus(), []);

  const search = useSearch(debounced);
  const terms = searchTerms(debounced);
  const ok = canSearch(debounced);
  const data = ok ? search.data : undefined;

  return (
    <main className={`${PAGE} py-6`}>
      <form role="search" onSubmit={(e) => { e.preventDefault(); setDebounced(q); }}>
        <input
          ref={input}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("search.placeholder")}
          aria-label={t("search.title")}
          className="w-full rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-base shadow-sm focus:border-zinc-500 focus:outline-none"
        />
      </form>
      <p className="mt-2 text-xs text-zinc-500">
        {q.trim() && !canSearch(q) ? t("search.tooShort") : search.isFetching && ok ? t("search.searching") : t("search.help")}
      </p>
      {search.isError && <p className="mt-4 text-sm text-red-600">{errorText(search.error)}</p>}

      {data && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[2fr_3fr]">
          <Card title={`${t("search.cases")} (${data.cases.length})`} padding="none">
            {data.cases.length === 0 ? (
              <p className="px-4 py-3 text-sm text-zinc-500">{t("search.none")}</p>
            ) : (
              <ul className="divide-y divide-zinc-200">
                {data.cases.map((c) => (
                  <li key={c.id}>
                    <Link href={`/cases/${c.id}`} className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-zinc-50">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium"><Marked text={c.title} terms={terms} /></span>
                        {!c.title_hit && <span className="text-xs text-zinc-500">{t("search.inDescription")}</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-xs">
                        <DueDate date={c.due_date} />
                        <StatusBadge status={c.status} kind={c.kind} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={`${t("search.posts")} (${data.posts.length})`} padding="none">
            {data.posts.length === 0 ? (
              <p className="px-4 py-3 text-sm text-zinc-500">{t("search.none")}</p>
            ) : (
              <ul className="divide-y divide-zinc-200">
                {data.posts.map((p) => (
                  <li key={p.event_id}>
                    <Link href={`/cases/${p.case_id}`} className="block px-4 py-2.5 hover:bg-zinc-50">
                      <span className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
                        <span className="font-medium text-zinc-800">{p.case_title}</span>
                        <span>·</span>
                        <span>{p.actor_name ?? t("common.unknown")}</span>
                        <span>·</span>
                        <span>{format.dateTime(p.created_at)}</span>
                        {p.parent_event_id && <span className="rounded bg-zinc-100 px-1.5">{t("search.reply")}</span>}
                        {p.is_private && <span className="rounded bg-amber-50 px-1.5 text-amber-800">🔒 {t("search.private")}</span>}
                      </span>
                      <span className="mt-0.5 block text-sm text-zinc-800">
                        <Marked text={excerpt(p.content_text ?? "", terms)} terms={terms} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {data.posts.length >= 30 && (
              <p className="border-t border-zinc-200 px-4 py-2 text-xs text-zinc-500">{t("search.firstOnly", { count: 30 })}</p>
            )}
          </Card>
        </div>
      )}
    </main>
  );
}

/** Text with the search words marked (plain text parts – never HTML). */
function Marked({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlight(text, terms).map((p, i) =>
        p.hit ? <mark key={i} className="rounded-sm bg-yellow-200 px-0.5 text-inherit">{p.text}</mark> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}
