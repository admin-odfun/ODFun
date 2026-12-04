import { redirect } from "next/navigation";
import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasVerifiedMfa } from "@/server/auth/mfa";
import { getAuthenticatedActor, type AuthenticatedActor } from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";
import { getWalletSummaryForActor } from "@/server/finance/wallet.service";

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
  const [directChildrenCount, totalDescendantCount, mfaEnabled, wallet, plEntitlement] = await Promise.all([
    actor.role === "CLIENT"
      ? Promise.resolve(0)
      : prisma.user.count({ where: { parentId: actor.userId, isArchived: false } }),
    actor.role === "CLIENT"
      ? Promise.resolve(0)
      : actor.role === "MASTER_ADMIN"
        ? prisma.user.count({ where: { id: { not: actor.userId }, isArchived: false } })
        : prisma.userHierarchyPath.count({
            where: { ancestorId: actor.userId, depth: { gt: 0 }, descendant: { isArchived: false } },
          }),
    hasVerifiedMfa(actor.userId),
    getWalletSummaryForActor(actor).catch(() => null),
    prisma.userEntitlement.findFirst({
      where: { userId: actor.userId, effectiveTo: null },
      select: { plSharePct: true },
    }),
  ]);

  return {
    directChildrenCount,
    totalDescendantCount,
    mfaEnabled,
    availableBalance: wallet?.availableBalance ?? "0.0000",
    exposureLocked: wallet?.exposureLocked ?? "0.0000",
    coinsReceived: wallet?.coinsReceived ?? "0.0000",
    coinsAllocated: wallet?.coinsAllocated ?? "0.0000",
    coinsUsed: wallet?.coinsUsed ?? "0.0000",
    plSharePct:
      actor.role === "MASTER_ADMIN"
        ? "100.00"
        : plEntitlement?.plSharePct
          ? Number(plEntitlement.plSharePct.toString()).toFixed(2)
          : "0.00",
  };
}
