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
  settlementFormulaStatus: "PENDING_RULE_CONFIRMATION" as const,
  settlementExecutionActive: false,
  hardcodedDefaultsRemoved: true,
  clientShareSupported: false,
  model: "PARENT_CONTROLLED_CAP" as const,
  multiChildSemantics: "PER_CHILD_EDGE_DIFF" as const,
  multiChildNote:
    "Each direct parent-child edge is bounded by 0% <= child <= parentGrantedPct. Sibling pool summation vs independent branch allocation and final bet settlement payouts remain deferred pending stakeholder confirmation.",
  note: "Parent-controlled P&L allocation active (0% to 100%, child <= parent cap; CLIENT fixed at 0%). Bet settlement payout calculations await stakeholder confirmation prior to Phase 5.",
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
  if (actorRole === "CLIENT") {
    return ZERO_DECIMAL;
  }

  const ent = await tx.userEntitlement.findFirst({
    where: { userId: actorUserId, effectiveTo: null },
    orderBy: [{ effectiveFrom: "desc" }],
    select: { plSharePct: true },
  });

  return toMoneyDecimal(ent?.plSharePct ?? 0);
}

async function resolveMaxDownlineGrantedPct(
  tx: Prisma.TransactionClient | typeof prisma,
  parentUserId: string
): Promise<Decimal> {
  const children = await tx.user.findMany({
    where: { parentId: parentUserId, isArchived: false },
    select: {
      entitlements: {
        where: { effectiveTo: null },
        take: 1,
        select: { plSharePct: true },
      },
    },
  });

  let maxPct = ZERO_DECIMAL;
  for (const c of children) {
    const childPct = toMoneyDecimal(c.entitlements[0]?.plSharePct ?? 0);
    if (childPct.gt(maxPct)) {
      maxPct = childPct;
    }
  }
  return maxPct;
}

export async function getPlShareOverviewForActor(actor: AuthenticatedActor) {
  if (actor.role === "CLIENT") {
    throw new FinanceForbiddenError(
      "Client accounts do not manage downline P&L share policies.",
      "क्लाइंट अकाउंट डाउनलाइन P&L शेयर नीति कॉन्फ़िगर नहीं कर सकते।",
      "CLIENT_PL_FORBIDDEN"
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

  const childItems = children.map((child) => {
    const activeEnt = child.entitlements[0] ?? null;
    const childPct = toMoneyDecimal(activeEnt?.plSharePct ?? 0);

    let maxDownlinePct = ZERO_DECIMAL;
    for (const gc of child.children) {
      const gcPct = toMoneyDecimal(gc.entitlements[0]?.plSharePct ?? 0);
      if (gcPct.gt(maxDownlinePct)) {
        maxDownlinePct = gcPct;
      }
    }

    const unallocatedFromActor = actorCap.minus(childPct);
    return {
      id: child.id,
      username: child.username,
      fullName: child.fullName,
      role: child.role,
      status: child.status,
      plSharePct: formatMoney(childPct, 2),
      plSharePctExact: formatMoney(childPct, 4),
      maxDownlineGrantedPct: formatMoney(maxDownlinePct, 2),
      unallocatedFromActorPct: formatMoney(
        unallocatedFromActor.lt(0) ? ZERO_DECIMAL : unallocatedFromActor,
        2
      ),
      lastUpdatedAt: activeEnt?.effectiveFrom.toISOString() ?? child.createdAt.toISOString(),
      configuredBy: activeEnt?.configurator ?? null,
      isConfigurable: child.role !== "CLIENT",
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

  const canConfigure = canConfigureDownlinePlShare(actor.role);
  const maxAllocationLimit = canConfigure ? formatMoney(actorCap, 2) : "0.00";

  return {
    actor: {
      userId: actor.userId,
      username: actor.username,
      role: actor.role,
      effectivePlSharePct: formatMoney(actorCap, 2),
      effectivePlSharePctExact: formatMoney(actorCap, 4),
      myGrantedPlSharePct: formatMoney(actorCap, 2),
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
  const maxDownlineGrantedPct = await resolveMaxDownlineGrantedPct(prisma, target.id);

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

    if (targetUser.role === "CLIENT") {
      throw new FinanceForbiddenError(
        "Client/Player accounts have fixed 0% P&L sharing entitlement.",
        "Client/Player अकाउंट का P&L शेयर 0% पर स्थिर रहता है।",
        "PL_CLIENT_SHARE_FORBIDDEN"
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
    if (newPct.gt(actorCap)) {
      throw new FinanceError(
        422,
        "PL_CAP_EXCEEDED",
        `Cannot grant ${newPct.toFixed(2)}% because your own effective P&L share cap is ${actorCap.toFixed(2)}%.`,
        `आप ${newPct.toFixed(2)}% नहीं दे सकते क्योंकि आपकी अपनी P&L सीमा ${actorCap.toFixed(2)}% है।`
      );
    }

    const maxChildDownline = await resolveMaxDownlineGrantedPct(tx, targetUser.id);
    if (newPct.lt(maxChildDownline)) {
      throw new FinanceError(
        422,
        "DOWNLINE_SHARE_EXCEEDS_NEW_PCT",
        `Cannot reduce ${targetUser.username} to ${newPct.toFixed(2)}% while a direct child already holds ${maxChildDownline.toFixed(2)}%.`,
        `${targetUser.username} का हिस्सा ${newPct.toFixed(2)}% तक कम नहीं किया जा सकता क्योंकि इसके डाउनलाइन के पास पहले से ${maxChildDownline.toFixed(2)}% है।`
      );
    }

    const currentEntitlement = await tx.userEntitlement.findFirst({
      where: { userId: targetUser.id, effectiveTo: null },
      orderBy: [{ effectiveFrom: "desc" }],
    });

    const previousPct = toMoneyDecimal(currentEntitlement?.plSharePct ?? 0);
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
      },
      afterState: {
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        targetRole: targetUser.role,
        plSharePct: newPct.toFixed(4),
        actorCapPct: actorCap.toFixed(4),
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
