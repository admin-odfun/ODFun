import { redirect } from "next/navigation";
import type { UserRole } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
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
  const [directChildrenCount, totalDescendantCount, mfaEnabled, wallet, plEntitlement, childEntitlementRows] =
    await Promise.all([
      actor.role === "PLAYER"
        ? Promise.resolve(0)
        : prisma.user.count({ where: { parentId: actor.userId, isArchived: false } }),
      actor.role === "PLAYER"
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
      actor.role === "PLAYER" || actor.role === "AGENT"
        ? Promise.resolve([])
        : prisma.user.findMany({
            where: { parentId: actor.userId, isArchived: false },
            select: {
              entitlements: {
                where: { effectiveTo: null },
                take: 1,
                select: { plSharePct: true },
              },
            },
          }),
    ]);

  const grantedDecimal =
    actor.role === "MASTER_ADMIN"
      ? new Decimal(100)
      : new Decimal(plEntitlement?.plSharePct?.toString() ?? "0");
  let allocatedDecimal = new Decimal(0);
  for (const child of childEntitlementRows) {
    allocatedDecimal = allocatedDecimal.plus(child.entitlements[0]?.plSharePct?.toString() ?? "0");
  }
  const poolLimit = actor.role === "AGENT" || actor.role === "PLAYER" ? new Decimal(0) : grantedDecimal;
  const remainingDecimal = poolLimit.minus(allocatedDecimal);

  return {
    directChildrenCount,
    totalDescendantCount,
    mfaEnabled,
    availableBalance: wallet?.availableBalance ?? "0.0000",
    exposureLocked: wallet?.exposureLocked ?? "0.0000",
    coinsReceived: wallet?.coinsReceived ?? "0.0000",
    coinsAllocated: wallet?.coinsAllocated ?? "0.0000",
    coinsUsed: wallet?.coinsUsed ?? "0.0000",
    plSharePct: grantedDecimal.toFixed(2),
    plAllocatedPct: allocatedDecimal.toFixed(2),
    plRemainingPct: (remainingDecimal.lt(0) ? new Decimal(0) : remainingDecimal).toFixed(2),
  };
}
