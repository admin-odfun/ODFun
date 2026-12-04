import type { Prisma, UserRole } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { canViewTargetUser, DIRECT_CHILD_ROLE } from "@/server/rbac/hierarchy";
import {
  AccountStatusError,
  FinanceError,
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
} from "./errors";
import { ZERO_DECIMAL, formatMoney, toMoneyDecimal } from "./money";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PCT_STRING_REGEX = /^\d{1,3}(?:\.\d{1,4})?$/;
const HUNDRED_PCT = new Decimal(100);

export const PL_POLICY_METADATA = {
  settlementFormulaStatus: "CONFIRMED_DIFFERENTIAL_OPTION_A" as const,
  settlementExecutionActive: true,
  openBetSnapshotPolicy: "OPTION_A_PLACEMENT_SNAPSHOT" as const,
  hardcodedDefaultsRemoved: true,
  clientShareSupported: false,
  playerShareSupported: false,
  model: "CUMULATIVE_DOWNLINE_POOL" as const,
  multiChildSemantics: "CUMULATIVE_POOL" as const,
  multiChildNote:
    "Cumulative Downline Allocation Pool active: SUM(all active direct child percentages) <= Parent Granted %. Bet placement captures an immutable OPTION A snapshot; settlement computes differential retained shares totaling 100%.",
  note: "Phase 4.4 Active: Differential P&L settlement uses immutable Bet Placement snapshots (OPTION A); PLAYER fixed at 0%; cumulative downline caps enforced.",
};

export function parsePlSharePercentage(value: unknown): Decimal {
  let raw: string;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new FinanceValidationError(
        "P&L percentage must be between 0 and 100.",
        "P&L प्रतिशत 0 से 100 के बीच होना चाहिए।"
      );
    }
    raw = value.toString();
  } else if (typeof value === "string") {
    raw = value.trim();
  } else if (value instanceof Decimal) {
    if (!value.isFinite() || value.lt(0) || value.gt(100)) {
      throw new FinanceValidationError(
        "P&L percentage must be between 0 and 100.",
        "P&L प्रतिशत 0 से 100 के बीच होना चाहिए।"
      );
    }
    raw = value.toFixed();
  } else {
    throw new FinanceValidationError(
      "Invalid P&L percentage format.",
      "P&L प्रतिशत का फॉर्मेट अमान्य है।"
    );
  }

  if (!PCT_STRING_REGEX.test(raw)) {
    throw new FinanceValidationError(
      "P&L percentage must be between 0 and 100 with up to 4 decimal places.",
      "P&L प्रतिशत 0 से 100 के बीच (दशमलव के बाद अधिकतम 4 अंक) होना चाहिए।"
    );
  }

  const pct = new Decimal(raw).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  if (!pct.isFinite() || pct.lt(0) || pct.gt(HUNDRED_PCT)) {
    throw new FinanceValidationError(
      "P&L percentage must be between 0 and 100.",
      "P&L प्रतिशत 0 से 100 के बीच होना चाहिए।"
    );
  }

  return pct;
}

export function canConfigureDownlinePlShare(role: UserRole): boolean {
  return role === "MASTER_ADMIN" || role === "MASTER" || role === "SUPER_AGENT";
}

async function resolveActorEffectiveCap(
  tx: Prisma.TransactionClient | typeof prisma,
  actorUserId: string,
  actorRole: UserRole
): Promise<Decimal> {
  if (actorRole === "MASTER_ADMIN") {
    return HUNDRED_PCT;
  }
  if (actorRole === "PLAYER") {
    return ZERO_DECIMAL;
  }

  const ent = await tx.userEntitlement.findFirst({
    where: { userId: actorUserId, effectiveTo: null },
    orderBy: [{ effectiveFrom: "desc" }],
    select: { plSharePct: true },
  });

  return toMoneyDecimal(ent?.plSharePct ?? 0);
}

interface DirectChildrenPoolSummary {
  totalAll: Decimal;
  totalExcludingTarget: Decimal;
  targetCurrentPct: Decimal;
  maxChildPct: Decimal;
  activeChildCount: number;
}

async function resolveDirectChildrenPoolSummary(
  tx: Prisma.TransactionClient | typeof prisma,
  parentUserId: string,
  excludeTargetId?: string
): Promise<DirectChildrenPoolSummary> {
  const children = await tx.user.findMany({
    where: { parentId: parentUserId, isArchived: false },
    select: {
      id: true,
      entitlements: {
        where: { effectiveTo: null },
        take: 1,
        select: { plSharePct: true },
      },
    },
  });

  let totalAll = ZERO_DECIMAL;
  let totalExcludingTarget = ZERO_DECIMAL;
  let targetCurrentPct = ZERO_DECIMAL;
  let maxChildPct = ZERO_DECIMAL;

  for (const c of children) {
    const childPct = toMoneyDecimal(c.entitlements[0]?.plSharePct ?? 0);
    totalAll = totalAll.plus(childPct);
    if (excludeTargetId && c.id === excludeTargetId) {
      targetCurrentPct = childPct;
    } else {
      totalExcludingTarget = totalExcludingTarget.plus(childPct);
    }
    if (childPct.gt(maxChildPct)) {
      maxChildPct = childPct;
    }
  }

  return {
    totalAll,
    totalExcludingTarget,
    targetCurrentPct,
    maxChildPct,
    activeChildCount: children.length,
  };
}

/**
 * Revalidates that the actor's active upward chain to MASTER_ADMIN has no archived nodes
 * and respects parent->child direct role & grant bounds before persisting any policy update.
 */
async function revalidateActorHierarchyChain(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  actorRole: UserRole,
  actorCap: Decimal
): Promise<void> {
  if (actorRole === "MASTER_ADMIN") {
    return;
  }

  const paths = await tx.userHierarchyPath.findMany({
    where: { descendantId: actorUserId, depth: { gt: 0 } },
    orderBy: [{ depth: "asc" }],
    select: {
      depth: true,
      ancestor: {
        select: {
          id: true,
          role: true,
          isArchived: true,
          entitlements: {
            where: { effectiveTo: null },
            take: 1,
            select: { plSharePct: true },
          },
        },
      },
    },
  });

  // Only enforce strict ancestor chain checks when hierarchy closure rows exist
  if (paths.length === 0) {
    return;
  }

  let childCap = actorCap;
  let childRole: UserRole = actorRole;

  for (const node of paths) {
    const anc = node.ancestor;
    if (anc.isArchived || DIRECT_CHILD_ROLE[anc.role] !== childRole) {
      throw new FinanceForbiddenError(
        "Hierarchy integrity check failed for P&L share update.",
        "P&L शेयर अपडेट के लिए पदानुक्रम जांच असफल रही।",
        "HIERARCHY_INTEGRITY_ERROR"
      );
    }
    const ancCap =
      anc.role === "MASTER_ADMIN"
        ? HUNDRED_PCT
        : toMoneyDecimal(anc.entitlements[0]?.plSharePct ?? 0);
    if (childCap.gt(ancCap)) {
      throw new FinanceError(
        422,
        "PL_CAP_EXCEEDED",
        `Branch entitlement hierarchy check failed: ${childRole} effective share (${childCap.toFixed(2)}%) exceeds parent ${anc.role} limit (${ancCap.toFixed(2)}%).`,
        `पदानुक्रम सीमा जांच असफल: ${childRole} का हिस्सा (${childCap.toFixed(2)}%) अपलाइन सीमा (${ancCap.toFixed(2)}%) से अधिक है।`
      );
    }
    childCap = ancCap;
    childRole = anc.role;
  }
}

export async function auditParentPlAllocations() {
  const parents = await prisma.user.findMany({
    where: { isArchived: false, role: { not: "PLAYER" } },
    select: {
      id: true,
      username: true,
      role: true,
      status: true,
      entitlements: {
        where: { effectiveTo: null },
        take: 1,
        select: { plSharePct: true },
      },
      children: {
        where: { isArchived: false },
        select: {
          id: true,
          username: true,
          role: true,
          status: true,
          entitlements: {
            where: { effectiveTo: null },
            take: 1,
            select: { plSharePct: true },
          },
        },
      },
    },
  });

  const exceptions: Array<{
    parentId: string;
    parentUsername: string;
    parentRole: UserRole;
    grantedPct: string;
    totalAllocatedPct: string;
    excessPct: string;
    nonZeroChildren: Array<{ id: string; username: string; role: UserRole; plSharePct: string }>;
  }> = [];

  for (const p of parents) {
    if (p.children.length === 0) continue;
    const granted =
      p.role === "MASTER_ADMIN"
        ? HUNDRED_PCT
        : toMoneyDecimal(p.entitlements[0]?.plSharePct ?? 0);
    let sum = ZERO_DECIMAL;
    const nonZeroChildren: Array<{ id: string; username: string; role: UserRole; plSharePct: string }> = [];

    for (const c of p.children) {
      const pct = toMoneyDecimal(c.entitlements[0]?.plSharePct ?? 0);
      sum = sum.plus(pct);
      if (pct.gt(0)) {
        nonZeroChildren.push({
          id: c.id,
          username: c.username,
          role: c.role,
          plSharePct: formatMoney(pct, 4),
        });
      }
    }

    if (sum.gt(granted)) {
      exceptions.push({
        parentId: p.id,
        parentUsername: p.username,
        parentRole: p.role,
        grantedPct: formatMoney(granted, 4),
        totalAllocatedPct: formatMoney(sum, 4),
        excessPct: formatMoney(sum.minus(granted), 4),
        nonZeroChildren,
      });
    }
  }

  return {
    checkedParents: parents.length,
    exceptionCount: exceptions.length,
    status: exceptions.length === 0 ? ("COMPLIANT" as const) : ("EXCEPTIONS_FOUND" as const),
    exceptions,
  };
}

export async function getPlShareOverviewForActor(actor: AuthenticatedActor) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Player accounts do not manage downline P&L share policies.",
      "प्लेयर अकाउंट डाउनलाइन P&L शेयर नीति कॉन्फ़िगर नहीं कर सकते।",
      "PLAYER_PL_FORBIDDEN"
    );
  }

  const expectedChildRole = DIRECT_CHILD_ROLE[actor.role];
  const actorCap = await resolveActorEffectiveCap(prisma, actor.userId, actor.role);

  const children = expectedChildRole
    ? await prisma.user.findMany({
        where: {
          parentId: actor.userId,
          role: expectedChildRole,
          isArchived: false,
        },
        orderBy: [{ createdAt: "desc" }],
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          status: true,
          createdAt: true,
          entitlements: {
            where: { effectiveTo: null },
            take: 1,
            orderBy: [{ effectiveFrom: "desc" }],
            select: {
              id: true,
              plSharePct: true,
              effectiveFrom: true,
              configurator: {
                select: { id: true, username: true, role: true },
              },
            },
          },
          children: {
            where: { isArchived: false },
            select: {
              entitlements: {
                where: { effectiveTo: null },
                take: 1,
                select: { plSharePct: true },
              },
            },
          },
        },
      })
    : [];

  let totalAllocatedToChildren = ZERO_DECIMAL;
  const childCalc = children.map((child) => {
    const activeEnt = child.entitlements[0] ?? null;
    const childPct = toMoneyDecimal(activeEnt?.plSharePct ?? 0);
    totalAllocatedToChildren = totalAllocatedToChildren.plus(childPct);

    let totalDownlineAllocated = ZERO_DECIMAL;
    for (const gc of child.children) {
      const gcPct = toMoneyDecimal(gc.entitlements[0]?.plSharePct ?? 0);
      totalDownlineAllocated = totalDownlineAllocated.plus(gcPct);
    }

    return { child, activeEnt, childPct, totalDownlineAllocated };
  });

  const canConfigure = canConfigureDownlinePlShare(actor.role);
  const effectivePoolLimit = canConfigure ? actorCap : ZERO_DECIMAL;
  const remainingCapacity = effectivePoolLimit.minus(totalAllocatedToChildren);
  const isOverAllocated = canConfigure && remainingCapacity.lt(0);
  const excessAllocated = isOverAllocated ? totalAllocatedToChildren.minus(effectivePoolLimit) : ZERO_DECIMAL;
  const allocationStatus = !canConfigure
    ? ("READ_ONLY" as const)
    : isOverAllocated
      ? ("OVER_ALLOCATED" as const)
      : remainingCapacity.eq(0)
        ? ("FULLY_ALLOCATED" as const)
        : ("AVAILABLE" as const);

  const childItems = childCalc.map(({ child, activeEnt, childPct, totalDownlineAllocated }) => {
    const otherChildrenAllocated = totalAllocatedToChildren.minus(childPct);
    const availableForThisChild = effectivePoolLimit.minus(otherChildrenAllocated);
    const clampedMaxPermitted = availableForThisChild.lt(0) ? ZERO_DECIMAL : availableForThisChild;
    const clampedActorRemaining = remainingCapacity.lt(0) ? ZERO_DECIMAL : remainingCapacity;

    return {
      id: child.id,
      username: child.username,
      fullName: child.fullName,
      role: child.role,
      status: child.status,
      plSharePct: formatMoney(childPct, 2),
      plSharePctExact: formatMoney(childPct, 4),
      totalDownlineAllocatedPct: formatMoney(totalDownlineAllocated, 2),
      maxDownlineGrantedPct: formatMoney(totalDownlineAllocated, 2),
      otherChildrenAllocatedPct: formatMoney(otherChildrenAllocated, 2),
      maxPermittedPct: canConfigure ? formatMoney(clampedMaxPermitted, 2) : "0.00",
      maxPermittedPctExact: canConfigure ? formatMoney(clampedMaxPermitted, 4) : "0.0000",
      unallocatedFromActorPct: formatMoney(clampedActorRemaining, 2),
      lastUpdatedAt: activeEnt?.effectiveFrom.toISOString() ?? child.createdAt.toISOString(),
      configuredBy: activeEnt?.configurator ?? null,
      isConfigurable: child.role !== "PLAYER",
    };
  });

  const directChildIds = childItems.map((c) => c.id);
  const auditWhere: Prisma.AuditLogWhereInput =
    actor.role === "MASTER_ADMIN"
      ? { action: "PL_SHARE_CONFIG_UPDATED" }
      : {
          action: "PL_SHARE_CONFIG_UPDATED",
          OR: [
            { targetId: actor.userId },
            { actorUserId: actor.userId },
            ...(directChildIds.length > 0 ? [{ targetId: { in: directChildIds } }] : []),
          ],
        };

  const recentAuditLogs = await prisma.auditLog.findMany({
    where: auditWhere,
    orderBy: [{ createdAt: "desc" }],
    take: 30,
    select: {
      id: true,
      actorUserId: true,
      actorRole: true,
      targetId: true,
      beforeState: true,
      afterState: true,
      ipAddress: true,
      userAgent: true,
      requestId: true,
      createdAt: true,
      actor: {
        select: { id: true, username: true, role: true },
      },
    },
  });

  const maxAllocationLimit = formatMoney(effectivePoolLimit, 2);

  return {
    actor: {
      userId: actor.userId,
      username: actor.username,
      role: actor.role,
      effectivePlSharePct: formatMoney(actorCap, 2),
      effectivePlSharePctExact: formatMoney(actorCap, 4),
      myGrantedPlSharePct: formatMoney(actorCap, 2),
      totalAllocatedToChildrenPct: formatMoney(totalAllocatedToChildren, 2),
      totalAllocatedToChildrenPctExact: formatMoney(totalAllocatedToChildren, 4),
      remainingAllocationCapacityPct: formatMoney(
        remainingCapacity.lt(0) ? ZERO_DECIMAL : remainingCapacity,
        2
      ),
      remainingAllocationCapacitySignedPct: formatMoney(remainingCapacity, 2),
      isOverAllocated,
      excessAllocatedPct: formatMoney(excessAllocated, 2),
      allocationStatus,
      maxAllocationLimitPct: maxAllocationLimit,
      canSelfEdit: false,
      canConfigureDirectChildren: canConfigure,
      targetChildRole: expectedChildRole,
    },
    children: childItems,
    recentAuditLogs: recentAuditLogs.map((log) => ({
      id: log.id,
      actorId: log.actorUserId,
      actorRole: log.actorRole,
      actor: log.actor ?? { id: log.actorUserId, username: "system", role: log.actorRole },
      targetId: log.targetId,
      beforeState: log.beforeState,
      afterState: log.afterState,
      requestId: log.requestId,
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      createdAt: log.createdAt.toISOString(),
    })),
    policyMetadata: PL_POLICY_METADATA,
  };
}

export async function getUserPlShareDetailsForActor(
  actor: AuthenticatedActor,
  targetUserId: string
) {
  if (!UUID_REGEX.test(targetUserId)) {
    throw new FinanceValidationError("Invalid userId UUID.", "अमान्य यूज़र आईडी।");
  }

  const allowed = await canViewTargetUser(actor, targetUserId);
  if (!allowed) {
    throw new FinanceForbiddenError(
      "Cross-branch or unauthorized P&L policy access is denied.",
      "अन्य branch या अनधिकृत P&L नीति देखना मना है।",
      "BRANCH_FORBIDDEN"
    );
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      username: true,
      fullName: true,
      role: true,
      status: true,
      parentId: true,
      isArchived: true,
      parent: {
        select: { id: true, username: true, role: true },
      },
      entitlements: {
        orderBy: [{ effectiveFrom: "desc" }],
        take: 25,
        select: {
          id: true,
          plSharePct: true,
          effectiveFrom: true,
          effectiveTo: true,
          configurator: {
            select: { id: true, username: true, role: true },
          },
        },
      },
    },
  });

  if (!target || target.isArchived) {
    throw new FinanceNotFoundError("User not found.", "यूज़र नहीं मिला।", "USER_NOT_FOUND");
  }

  const active = target.entitlements.find((e) => e.effectiveTo === null) ?? null;
  const effectivePct =
    target.role === "MASTER_ADMIN" ? HUNDRED_PCT : toMoneyDecimal(active?.plSharePct ?? 0);
  const downlineSummary = await resolveDirectChildrenPoolSummary(prisma, target.id);
  const maxDownlineGrantedPct = downlineSummary.totalAll;

  const auditHistory = await prisma.auditLog.findMany({
    where: {
      action: "PL_SHARE_CONFIG_UPDATED",
      targetType: "USER_ENTITLEMENT",
      targetId: target.id,
    },
    orderBy: [{ createdAt: "desc" }],
    take: 25,
    select: {
      id: true,
      actorUserId: true,
      actorRole: true,
      targetId: true,
      beforeState: true,
      afterState: true,
      ipAddress: true,
      userAgent: true,
      requestId: true,
      createdAt: true,
      actor: { select: { id: true, username: true, role: true } },
    },
  });

  return {
    user: {
      id: target.id,
      username: target.username,
      fullName: target.fullName,
      role: target.role,
      status: target.status,
      parent: target.parent,
      effectivePlSharePct: formatMoney(effectivePct, 2),
      effectivePlSharePctExact: formatMoney(effectivePct, 4),
      maxDownlineGrantedPct: formatMoney(maxDownlineGrantedPct, 2),
    },
    history: target.entitlements.map((e) => ({
      id: e.id,
      plSharePct: formatMoney(e.plSharePct, 2),
      effectiveFrom: e.effectiveFrom.toISOString(),
      effectiveTo: e.effectiveTo ? e.effectiveTo.toISOString() : null,
      configuredBy: e.configurator,
    })),
    auditLogs: auditHistory.map((log) => ({
      id: log.id,
      actorId: log.actorUserId,
      actorRole: log.actorRole,
      actor: log.actor,
      targetId: log.targetId,
      beforeState: log.beforeState,
      afterState: log.afterState,
      requestId: log.requestId,
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      createdAt: log.createdAt.toISOString(),
    })),
    policyMetadata: PL_POLICY_METADATA,
  };
}

export async function updateDirectChildPlShare(
  actor: AuthenticatedActor,
  targetUserId: string,
  input: { plSharePct: unknown; reason?: string | null },
  meta: RequestMeta
) {
  if (!canConfigureDownlinePlShare(actor.role)) {
    throw new FinanceForbiddenError(
      `Role ${actor.role} cannot configure downline P&L sharing policies.`,
      `${actor.role} रोल डाउनलाइन P&L शेयर प्रतिशत नहीं बदल सकता।`,
      "PL_CONFIG_FORBIDDEN"
    );
  }

  if (!UUID_REGEX.test(targetUserId)) {
    throw new FinanceValidationError("Valid target userId UUID is required.", "मान्य यूज़र आईडी आवश्यक है।");
  }

  if (targetUserId === actor.userId) {
    throw new FinanceForbiddenError(
      "You cannot modify your own P&L share ceiling.",
      "आप स्वयं का P&L शेयर प्रतिशत नहीं बदल सकते।",
      "SELF_PL_EDIT_FORBIDDEN"
    );
  }

  const newPct = parsePlSharePercentage(input.plSharePct);
  const reason = input.reason?.trim() ? input.reason.trim().slice(0, 300) : null;
  const expectedChildRole = DIRECT_CHILD_ROLE[actor.role];

  return prisma.$transaction(async (tx) => {
    const lockIds = [actor.userId, targetUserId].sort();
    for (const id of lockIds) {
      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${id}::uuid FOR UPDATE`;
    }

    const [actorUser, targetUser] = await Promise.all([
      tx.user.findUnique({
        where: { id: actor.userId },
        select: { id: true, username: true, role: true, status: true, isArchived: true },
      }),
      tx.user.findUnique({
        where: { id: targetUserId },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          parentId: true,
          status: true,
          isArchived: true,
        },
      }),
    ]);

    if (!actorUser || actorUser.isArchived) {
      throw new FinanceNotFoundError("Actor account not found.", "यूज़र नहीं मिला।");
    }

    if (!targetUser || targetUser.isArchived) {
      throw new FinanceNotFoundError("Target user not found.", "लक्ष्य यूज़र नहीं मिला।", "USER_NOT_FOUND");
    }

    if (targetUser.role === "PLAYER") {
      throw new FinanceForbiddenError(
        "Player accounts have fixed 0% P&L sharing entitlement.",
        "प्लेयर अकाउंट का P&L शेयर 0% पर स्थिर रहता है।",
        "PL_PLAYER_SHARE_FORBIDDEN"
      );
    }

    if (targetUser.parentId !== actorUser.id || targetUser.role !== expectedChildRole) {
      throw new FinanceForbiddenError(
        "P&L sharing can only be configured for your direct child account.",
        "P&L शेयरिंग केवल आपके सीधे डायरेक्ट चाइल्ड अकाउंट के लिए सेट की जा सकती है।",
        "NOT_DIRECT_CHILD"
      );
    }

    if (actorUser.status !== "ACTIVE") {
      throw new AccountStatusError(
        "Your account status must be ACTIVE to update P&L sharing policies.",
        "P&L नीति अपडेट करने के लिए आपका अकाउंट ACTIVE होना चाहिए।"
      );
    }

    const actorCap = await resolveActorEffectiveCap(tx, actorUser.id, actorUser.role);
    await revalidateActorHierarchyChain(tx, actorUser.id, actorUser.role, actorCap);

    const actorPool = await resolveDirectChildrenPoolSummary(tx, actorUser.id, targetUser.id);
    const previousPct = actorPool.targetCurrentPct;
    const previousAggregatePct = actorPool.totalAll;
    const previousRemainingPct = actorCap.minus(previousAggregatePct);
    const newAggregatePct = actorPool.totalExcludingTarget.plus(newPct);
    const remainingCapacityPct = actorCap.minus(newAggregatePct);

    // Phase 4.3.2 (A2): Allow strict downward remediation ONLY when parent was already over-allocated
    const isStrictDownwardRemediation =
      previousAggregatePct.gt(actorCap) && newPct.lt(previousPct);

    if (newPct.gt(actorCap) || (newAggregatePct.gt(actorCap) && !isStrictDownwardRemediation)) {
      const availableBeforeTarget = actorCap.minus(actorPool.totalExcludingTarget);
      const maxPermittedForTarget = availableBeforeTarget.lt(0) ? ZERO_DECIMAL : availableBeforeTarget;
      throw new FinanceError(
        422,
        "PL_CAP_EXCEEDED",
        `Cannot allocate ${newPct.toFixed(2)}% to @${targetUser.username}. Cumulative direct-child allocation would reach ${newAggregatePct.toFixed(2)}% (other children: ${actorPool.totalExcludingTarget.toFixed(2)}% + requested: ${newPct.toFixed(2)}%), exceeding your granted cap of ${actorCap.toFixed(2)}% (maximum available: ${maxPermittedForTarget.toFixed(2)}%).`,
        `@${targetUser.username} को ${newPct.toFixed(2)}% नहीं दिया जा सकता। कुल डायरेक्ट चाइल्ड हिस्सा ${newAggregatePct.toFixed(2)}% हो जाएगा (अन्य: ${actorPool.totalExcludingTarget.toFixed(2)}% + नया: ${newPct.toFixed(2)}%), जो आपकी सीमा ${actorCap.toFixed(2)}% से अधिक है (अधिकतम उपलब्ध: ${maxPermittedForTarget.toFixed(2)}%)।`
      );
    }

    const downlinePool = await resolveDirectChildrenPoolSummary(tx, targetUser.id);
    if (newPct.lt(downlinePool.totalAll)) {
      throw new FinanceError(
        422,
        "DOWNLINE_TOTAL_EXCEEDS_NEW_CAP",
        `Cannot reduce @${targetUser.username} to ${newPct.toFixed(2)}% while active direct children hold a combined ${downlinePool.totalAll.toFixed(2)}%. Reduce downline child allocations first.`,
        `@${targetUser.username} का हिस्सा ${newPct.toFixed(2)}% तक कम नहीं किया जा सकता क्योंकि इसके सक्रिय डायरेक्ट चाइल्ड के पास कुल ${downlinePool.totalAll.toFixed(2)}% आवंटित है।`
      );
    }

    const currentEntitlement = await tx.userEntitlement.findFirst({
      where: { userId: targetUser.id, effectiveTo: null },
      orderBy: [{ effectiveFrom: "desc" }],
    });

    const now = new Date();

    if (currentEntitlement) {
      await tx.userEntitlement.updateMany({
        where: { userId: targetUser.id, effectiveTo: null },
        data: { effectiveTo: now },
      });
    }

    const createdEntitlement = await tx.userEntitlement.create({
      data: {
        userId: targetUser.id,
        plSharePct: newPct.toFixed(4),
        matchCommPct: currentEntitlement?.matchCommPct ?? "0.0000",
        sessionCommPct: currentEntitlement?.sessionCommPct ?? "0.0000",
        casinoCommPct: currentEntitlement?.casinoCommPct ?? "0.0000",
        effectiveFrom: now,
        effectiveTo: null,
        configuredBy: actorUser.id,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: actorUser.id,
      actorRole: actorUser.role,
      action: "PL_SHARE_CONFIG_UPDATED",
      targetType: "USER_ENTITLEMENT",
      targetId: targetUser.id,
      beforeState: {
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        targetRole: targetUser.role,
        plSharePct: previousPct.toFixed(4),
        previousAggregateAllocatedPct: previousAggregatePct.toFixed(4),
        previousRemainingCapacityPct: previousRemainingPct.toFixed(4),
      },
      afterState: {
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        targetRole: targetUser.role,
        plSharePct: newPct.toFixed(4),
        actorCapPct: actorCap.toFixed(4),
        previousAggregateAllocatedPct: previousAggregatePct.toFixed(4),
        newAggregateAllocatedPct: newAggregatePct.toFixed(4),
        remainingCapacityPct: remainingCapacityPct.toFixed(4),
        reason,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    return {
      user: {
        id: targetUser.id,
        username: targetUser.username,
        fullName: targetUser.fullName,
        role: targetUser.role,
      },
      previousPlSharePct: formatMoney(previousPct, 2),
      plSharePct: formatMoney(newPct, 2),
      plSharePctExact: formatMoney(newPct, 4),
      previousAggregateAllocatedPct: formatMoney(previousAggregatePct, 2),
      newAggregateAllocatedPct: formatMoney(newAggregatePct, 2),
      remainingCapacityPct: formatMoney(remainingCapacityPct, 2),
      effectiveFrom: createdEntitlement.effectiveFrom.toISOString(),
      configuredBy: {
        id: actorUser.id,
        username: actorUser.username,
        role: actorUser.role,
      },
      reason,
      policyMetadata: PL_POLICY_METADATA,
    };
  });
}
