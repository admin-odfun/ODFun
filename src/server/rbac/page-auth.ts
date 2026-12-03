import { redirect } from "next/navigation";
import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasVerifiedMfa } from "@/server/auth/mfa";
import { getAuthenticatedActor, type AuthenticatedActor } from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

export async function requirePortalActor(requiredRole?: UserRole): Promise<AuthenticatedActor> {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/login");
  }
  if (requiredRole && actor.role !== requiredRole) {
    redirect(ROLE_DASHBOARD_PATH[actor.role]);
  }
  return actor;
}

export async function getDashboardStatsForActor(actor: AuthenticatedActor) {
  const [directChildrenCount, totalDescendantCount, mfaEnabled] = await Promise.all([
    actor.role === "CLIENT"
      ? Promise.resolve(0)
      : prisma.user.count({ where: { parentId: actor.userId } }),
    actor.role === "CLIENT"
      ? Promise.resolve(0)
      : actor.role === "MASTER_ADMIN"
        ? prisma.user.count({ where: { id: { not: actor.userId } } })
        : prisma.userHierarchyPath.count({
            where: { ancestorId: actor.userId, depth: { gt: 0 } },
          }),
    hasVerifiedMfa(actor.userId),
  ]);

  return { directChildrenCount, totalDescendantCount, mfaEnabled };
}
