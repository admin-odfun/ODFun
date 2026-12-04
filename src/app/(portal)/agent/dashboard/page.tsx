import type { Metadata } from "next";
import { RoleDashboardView } from "@/components/dashboard/RoleDashboardView";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { getDashboardStatsForActor, requirePortalActor } from "@/server/rbac/page-auth";

export const metadata: Metadata = { title: "एजेंट डैशबोर्ड" };

export default async function AgentDashboardPage() {
  const actor = await requirePortalActor("AGENT");
  const stats = await getDashboardStatsForActor(actor);
  return (
    <RoleDashboardView
      role={actor.role}
      username={actor.username}
      locale={actor.preferredLocale === "en" ? "en" : ("hi-en" as AppLocale)}
      {...stats}
    />
  );
}
