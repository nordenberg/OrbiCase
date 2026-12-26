"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { AppHeader } from "@/components/app-header";
import { emptySubcase, INPUT, readSubcase, SubcaseFields, type SubcaseDraft } from "@/components/planning/team-forms";
import { Card, PAGE } from "@/components/ui";
import { useErrorText } from "@/lib/i18n";
import { useMe, useMyPlanningOrgs, usePlanningPeople, useTeamCreateProject, useTeamPeople } from "@/lib/queries";

/**
 * A new project from team planning (decision 2026-12-26, 0038): name, owner, members and its
 * first subcases. Marked in the project as created from team planning.
 */
export default function NewTeamProjectPage() {
  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <Suspense fallback={null}>
          <NewProject />
        </Suspense>
      </main>
    </>
  );
}

function NewProject() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe().data;
  const org = params.get("org") ?? "";
  const from = params.get("from");
  const back = from?.startsWith("/planning/team") ? from : `/planning/team?org=${org}`;
  const orgName = useMyPlanningOrgs(me).data?.find((o) => o.id === org)?.name ?? "";
  const people = usePlanningPeople(org || null).data ?? [];  // owner and members: anyone in the organization
  const team = useTeamPeople(org || null).data ?? [];          // work: only the team (0039)
  const create = useTeamCreateProject(org);
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState("");
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [subs, setSubs] = useState<SubcaseDraft[]>([emptySubcase()]);
  const ownerId = owner || me || "";

  // Rows left empty are skipped; a started row must be complete.
  const started = subs.filter((s) => s.title.trim() || s.assignee || s.hours || s.due);
  const ready = started.map(readSubcase);
  const ok = title.trim() && ownerId && ready.every(Boolean);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    create.mutate(
      { title: title.trim(), owner: ownerId, members: [...members].filter((m) => m !== ownerId),
        subcases: ready.filter((r): r is NonNullable<typeof r> => Boolean(r)) },
      { onSuccess: (id) => router.push(`/planning/team/case/${id}?org=${org}&from=${encodeURIComponent(back)}`) },
    );
  };
  const toggle = (id: string) => setMembers((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <Link href={back} className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700">
        ← {t("planning.backToTeam")}
      </Link>
      <form onSubmit={submit} className="mt-4 max-w-3xl space-y-4">
        <Card title={t("planning.newProject")} meta={orgName}>
          <div className="space-y-3 text-sm">
            <p className="text-xs text-zinc-500">{t("planning.newProjectHelp", { org: orgName })}</p>
            <label className="grid grid-cols-[8rem_1fr] items-center gap-2">
              <span className="text-xs text-zinc-500">{t("planning.projectTitle")}</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={500} autoFocus className={INPUT} />
            </label>
            <label className="grid grid-cols-[8rem_1fr] items-center gap-2">
              <span className="text-xs text-zinc-500">{t("planning.projectOwner")}</span>
              <select value={ownerId} onChange={(e) => setOwner(e.target.value)} className={INPUT}>
                {people.map((p) => (
                  <option key={p.user_id} value={p.user_id}>{p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown"))}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-[8rem_1fr] gap-2">
              <span className="pt-1 text-xs text-zinc-500">{t("planning.projectMembers")}</span>
              <div>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {people.filter((p) => p.user_id !== ownerId).map((p) => (
                    <label key={p.user_id} className="flex items-center gap-1.5">
                      <input type="checkbox" checked={members.has(p.user_id)} onChange={() => toggle(p.user_id)} />
                      {p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown"))}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-zinc-500">{t("planning.projectMembersHelp")}</p>
              </div>
            </div>
          </div>
        </Card>
        <Card title={t("planning.subcases")}>
          <div className="space-y-2">
            {subs.map((s, i) => (
              <SubcaseFields key={i} value={s} people={team} onChange={(v) => setSubs((all) => all.map((x, j) => (j === i ? v : x)))} />
            ))}
            <button type="button" onClick={() => setSubs((all) => [...all, emptySubcase(all.at(-1)?.assignee)])}
              className="text-sm text-zinc-600 hover:text-zinc-900">{t("planning.addRow")}</button>
          </div>
        </Card>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={!ok || create.isPending}
            className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {t("planning.createProject")}
          </button>
          {create.isError && <p className="text-sm text-red-600">{errorText(create.error)}</p>}
        </div>
      </form>
    </>
  );
}
