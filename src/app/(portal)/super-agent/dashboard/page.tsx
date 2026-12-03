import { RoleDashboardView } from "@/components/dashboard/RoleDashboardView";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { getDashboardStatsForActor, requirePortalActor } from "@/server/rbac/page-auth";

export default async function SuperAgentDashboardPage() {
  const actor = await requirePortalActor("SUPER_AGENT");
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
