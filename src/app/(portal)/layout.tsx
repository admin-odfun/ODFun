import type { Metadata } from "next";
import { PortalShell } from "@/components/layout/PortalShell";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";
import { requirePortalActor } from "@/server/rbac/page-auth";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePortalActor();

  return (
    <PortalShell
      user={{
        userId: actor.userId,
        username: actor.username,
        fullName: actor.fullName,
        role: actor.role,
        preferredLocale: actor.preferredLocale,
        dashboardPath: ROLE_DASHBOARD_PATH[actor.role],
        mustChangePassword: actor.mustChangePassword ?? false,
      }}
    >
      {children}
    </PortalShell>
  );
}
