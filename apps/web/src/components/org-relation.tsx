"use client";

import { useTranslation } from "react-i18next";
import { useFormat } from "@/lib/i18n";
import type { MyOrg } from "@/lib/queries";

/** What an organization is to me and my role there (0061): "Customer · engagement 1 Mar – 30 Jun · Member". */
export function OrgRelation({ org }: { org: MyOrg }) {
  const { t } = useTranslation();
  const format = useFormat();
  const kind = org.kind === "managed"
    ? t("myOrgs.kind.managed", { by: org.managed_by_name ?? "" })
    : t(`myOrgs.kind.${org.kind}`);
  const period = org.starts_on
    ? org.ends_on
      ? t("engagementNotice.period", { from: format.date(org.starts_on), to: format.date(org.ends_on) })
      : t("engagementNotice.from", { from: format.date(org.starts_on) })
    : null;
  const parts = [
    kind,
    period && t("myOrgs.engagement", { period }),
    org.waiting && t(`myOrgs.waiting.${org.waiting}`),
    org.role && t(`org.roles.${org.role}`),
  ].filter(Boolean);
  return <span className="text-xs text-zinc-500">{parts.join(" · ")}</span>;
}
