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
  const [
    directChildrenCount,
    totalDescendantCount,
    mfaEnabled,
    wallet,
    plEntitlement,
    childEntitlementRows,
    directChildrenPreview,
    recentLedgerRows,
    actorPlDistributions,
    masterAdminRoleGroups,
    latestReconRun,
    totalPlSettlementCount,
    recentAuditRows,
    playerRecentBets,
  ] = await Promise.all([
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
    actor.role === "PLAYER"
      ? Promise.resolve([])
      : prisma.user.findMany({
          where: { parentId: actor.userId, isArchived: false },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: {
            id: true,
            username: true,
            fullName: true,
            role: true,
            status: true,
            account: {
              select: { availableCoins: true, walletBalance: true },
            },
            entitlements: {
              where: { effectiveTo: null },
              take: 1,
              select: { plSharePct: true },
            },
          },
        }),
    prisma.ledgerEntry.findMany({
      where: { accountScope: "USER", accountUserId: actor.userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: {
        id: true,
        direction: true,
        category: true,
        amount: true,
        createdAt: true,
        financialTransaction: {
          select: { id: true, transactionRef: true },
        },
      },
    }),
    actor.role === "PLAYER"
      ? Promise.resolve([])
      : prisma.pLShareDistribution.findMany({
          where: {
            beneficiaryUserId: actor.userId,
            plSettlement: { status: "POSTED" },
          },
          select: { amount: true },
        }),
    actor.role === "MASTER_ADMIN"
      ? prisma.user.groupBy({
          by: ["role"],
          where: { isArchived: false },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    actor.role === "MASTER_ADMIN"
      ? prisma.reconciliationRun.findFirst({
          orderBy: { runAt: "desc" },
          select: { status: true, discrepanciesCount: true, runAt: true },
        })
      : Promise.resolve(null),
    actor.role === "MASTER_ADMIN"
      ? prisma.pLSettlement.count({ where: { status: "POSTED" } })
      : Promise.resolve(0),
    actor.role === "MASTER_ADMIN"
      ? prisma.auditLog.findMany({
          orderBy: { createdAt: "desc" },
          take: 5,
          select: {
            id: true,
            action: true,
            targetType: true,
            createdAt: true,
            actor: { select: { username: true } },
          },
        })
      : Promise.resolve([]),
    actor.role === "PLAYER"
      ? prisma.bet.findMany({
          where: { playerId: actor.userId },
          orderBy: { placedAt: "desc" },
          take: 5,
          select: {
            id: true,
            betRef: true,
            selection: true,
            side: true,
            stake: true,
            status: true,
            playerNetPl: true,
            placedAt: true,
            market: { select: { eventName: true } },
          },
        })
      : Promise.resolve([]),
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

  let retainedPlNet = new Decimal(0);
  for (const row of actorPlDistributions) {
    retainedPlNet = retainedPlNet.plus(row.amount.toString());
  }

  const roleCounts: Record<UserRole, number> = {
    MASTER_ADMIN: 0,
    MASTER: 0,
    SUPER_AGENT: 0,
    AGENT: 0,
    PLAYER: 0,
  };
  for (const grp of masterAdminRoleGroups) {
    roleCounts[grp.role] = grp._count._all;
  }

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
    retainedPlNet: retainedPlNet.toFixed(4),
    roleCounts,
    reconciliationStatus: latestReconRun?.status ?? "PASS",
    reconciliationDiscrepancies: latestReconRun?.discrepanciesCount ?? 0,
    totalPlSettlementCount,
    directChildren: directChildrenPreview.map((c) => ({
      id: c.id,
      username: c.username,
      fullName: c.fullName,
      role: c.role,
      status: c.status,
      balance:
        c.role === "PLAYER"
          ? (c.account?.walletBalance.toString() ?? "0.0000")
          : (c.account?.availableCoins.toString() ?? "0.0000"),
      plSharePct: c.entitlements[0]?.plSharePct.toFixed(2) ?? "0.00",
    })),
    recentTransactions: recentLedgerRows.map((le) => ({
      id: le.id.toString(),
      transactionId: le.financialTransaction?.id ?? null,
      transactionRef: le.financialTransaction?.transactionRef ?? le.id.toString(),
      direction: le.direction,
      category: le.category,
      amount: le.amount.toString(),
      createdAt: le.createdAt.toISOString(),
    })),
    recentAuditLogs: recentAuditRows.map((a) => ({
      id: a.id,
      action: a.action,
      targetType: a.targetType,
      actorUsername: a.actor?.username ?? "system",
      createdAt: a.createdAt.toISOString(),
    })),
    recentBets: playerRecentBets.map((b) => ({
      id: b.id,
      betRef: b.betRef,
      eventName: b.market.eventName,
      selection: b.selection,
      side: b.side,
      stake: b.stake.toString(),
      status: b.status,
      playerNetPl: b.playerNetPl?.toString() ?? "0.0000",
      placedAt: b.placedAt.toISOString(),
    })),
  };
}
