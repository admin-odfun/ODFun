import { RoleDashboardView } from "@/components/dashboard/RoleDashboardView";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { getDashboardStatsForActor, requirePortalActor } from "@/server/rbac/page-auth";

export default async function MasterAdminDashboardPage() {
  const actor = await requirePortalActor("MASTER_ADMIN");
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
