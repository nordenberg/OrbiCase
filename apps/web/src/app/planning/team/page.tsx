"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { AppHeader } from "@/components/app-header";
import { TeamPlanning } from "@/components/planning/team";
import { LendingCard } from "@/components/planning/lending";
import { Card, PAGE } from "@/components/ui";
import { useMe, useMyPlanningOrgs } from "@/lib/queries";

/** Team planning for an organization I administer (?org=): people × weeks and projects × weeks. */
export default function TeamPage() {
  return (
    <>
      <AppHeader />
      <main className={`${PAGE} py-6`}>
        <Suspense fallback={null}>
          <Team />
        </Suspense>
      </main>
    </>
  );
}

function Team() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe().data;
  const orgs = useMyPlanningOrgs(me);
  const mine = orgs.data?.filter((o) => o.is_admin && o.has_planning && o.org_type === "business") ?? [];
  const org = mine.find((o) => o.id === params.get("org")) ?? mine[0];

  return (
    <>
      <Link href="/planning" className="text-sm text-zinc-500 hover:underline">← {t("planning.back")}</Link>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("planning.teamPlanning")}</h1>
        {mine.length > 1 && org && (
          <select value={org.id} onChange={(e) => router.replace(`/planning/team?org=${e.target.value}`)}
            className="rounded-md border border-zinc-300 px-2 py-1 text-sm">
            {mine.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </div>
      {orgs.isSuccess && !org && <Card className="mt-4"><p className="text-sm text-zinc-500">{t("planning.noTeam")}</p></Card>}
      {org && <div className="mt-4"><TeamPlanning key={org.id} org={org} /></div>}
      {/* Engagements are the team's: who of us is lent to which customer (0063). */}
      {org && me && orgs.data && <div className="mt-4"><LendingCard key={org.id} me={me} orgs={orgs.data} defaultLender={org.id} fixedLender /></div>}
    </>
  );
}
