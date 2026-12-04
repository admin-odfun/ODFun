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

export const COMMISSION_POLICY_METADATA = {
  model: "CUMULATIVE_DOWNLINE_POOL_DIFFERENTIAL" as const,
  snapshotPolicy: "OPTION_A_BET_PLACEMENT_SNAPSHOT" as const,
  matchBasis: "SETTLED_NET_LOSS" as const,
  sessionBasis: "SETTLED_STAKE" as const,
  casinoBasis: "SETTLED_TURNOVER_STAKE" as const,
  ledgerCounterparty: "PAIRWISE_PARENT_DEBIT_TO_CHILD_CREDIT" as const,
  playerCommissionSupported: false,
  note: "Match Commission applies only to losing Match Bets (basis: Player Net Loss). Session & Casino Commissions apply to all settled bets (basis: Stake/Turnover), with per-category Casino overrides. All three use differential cumulative downline pools and Bet Placement snapshots.",
};

export function parseCommissionPercentage(value: unknown, label = "कमीशन"): Decimal {
  let raw: string;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new FinanceValidationError(
        `${label} percentage must be between 0 and 100.`,
        `${label} प्रतिशत 0 से 100 के बीच होना चाहिए।`
      );
    }
    raw = value.toString();
  } else if (typeof value === "string") {
    raw = value.trim();
  } else if (value instanceof Decimal) {
    if (!value.isFinite() || value.lt(0) || value.gt(100)) {
      throw new FinanceValidationError(
        `${label} percentage must be between 0 and 100.`,
        `${label} प्रतिशत 0 से 100 के बीच होना चाहिए।`
      );
    }
    raw = value.toFixed();
  } else {
    throw new FinanceValidationError(
      `Invalid ${label} percentage format.`,
      `${label} प्रतिशत का फॉर्मेट अमान्य है।`
    );
  }

  if (!PCT_STRING_REGEX.test(raw)) {
    throw new FinanceValidationError(
      `${label} percentage must be between 0 and 100 with up to 4 decimal places.`,
      `${label} प्रतिशत 0 से 100 के बीच (दशमलव के बाद अधिकतम 4 अंक) होना चाहिए।`
    );
  }

  const pct = new Decimal(raw).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  if (!pct.isFinite() || pct.lt(0) || pct.gt(HUNDRED_PCT)) {
    throw new FinanceValidationError(
      `${label} percentage must be between 0 and 100.`,
      `${label} प्रतिशत 0 से 100 के बीच होना चाहिए।`
    );
  }

  return pct;
}

export function canConfigureDownlineCommission(role: UserRole): boolean {
  return role === "MASTER_ADMIN" || role === "MASTER" || role === "SUPER_AGENT";
}

async function resolveActorCommissionCaps(
  tx: Prisma.TransactionClient | typeof prisma,
  actorUserId: string,
  actorRole: UserRole
): Promise<{ matchCommPct: Decimal; sessionCommPct: Decimal; casinoCommPct: Decimal }> {
  if (actorRole === "MASTER_ADMIN") {
    return { matchCommPct: HUNDRED_PCT, sessionCommPct: HUNDRED_PCT, casinoCommPct: HUNDRED_PCT };
  }
  if (actorRole === "PLAYER") {
    return { matchCommPct: ZERO_DECIMAL, sessionCommPct: ZERO_DECIMAL, casinoCommPct: ZERO_DECIMAL };
  }

  const ent = await tx.userEntitlement.findFirst({
    where: { userId: actorUserId, effectiveTo: null },
    orderBy: [{ effectiveFrom: "desc" }],
    select: { matchCommPct: true, sessionCommPct: true, casinoCommPct: true },
  });

  return {
    matchCommPct: toMoneyDecimal(ent?.matchCommPct),
    sessionCommPct: toMoneyDecimal(ent?.sessionCommPct),
    casinoCommPct: toMoneyDecimal(ent?.casinoCommPct),
  };
}

async function resolveDirectChildrenCommissionPool(
  tx: Prisma.TransactionClient | typeof prisma,
  parentUserId: string,
  excludeChildId?: string
): Promise<{
  matchTotalAll: Decimal;
  matchTotalExcludingTarget: Decimal;
  targetCurrentMatchPct: Decimal;
  sessionTotalAll: Decimal;
  sessionTotalExcludingTarget: Decimal;
  targetCurrentSessionPct: Decimal;
  casinoTotalAll: Decimal;
  casinoTotalExcludingTarget: Decimal;
  targetCurrentCasinoPct: Decimal;
  activeChildCount: number;
}> {
  const children = await tx.user.findMany({
    where: { parentId: parentUserId, isArchived: false },
    select: {
      id: true,
      role: true,
      entitlements: {
        where: { effectiveTo: null },
        orderBy: [{ effectiveFrom: "desc" }],
        take: 1,
        select: { matchCommPct: true, sessionCommPct: true, casinoCommPct: true },
      },
    },
  });

  let matchTotalAll = ZERO_DECIMAL;
  let matchTotalExcludingTarget = ZERO_DECIMAL;
  let targetCurrentMatchPct = ZERO_DECIMAL;

  let sessionTotalAll = ZERO_DECIMAL;
  let sessionTotalExcludingTarget = ZERO_DECIMAL;
  let targetCurrentSessionPct = ZERO_DECIMAL;

  let casinoTotalAll = ZERO_DECIMAL;
  let casinoTotalExcludingTarget = ZERO_DECIMAL;
  let targetCurrentCasinoPct = ZERO_DECIMAL;

  let activeChildCount = 0;

  for (const child of children) {
    if (child.role === "PLAYER") continue;
    activeChildCount += 1;

    const mPct = toMoneyDecimal(child.entitlements[0]?.matchCommPct);
    const sPct = toMoneyDecimal(child.entitlements[0]?.sessionCommPct);
    const cPct = toMoneyDecimal(child.entitlements[0]?.casinoCommPct);

    matchTotalAll = matchTotalAll.plus(mPct);
    sessionTotalAll = sessionTotalAll.plus(sPct);
    casinoTotalAll = casinoTotalAll.plus(cPct);

    if (excludeChildId && child.id === excludeChildId) {
      targetCurrentMatchPct = mPct;
      targetCurrentSessionPct = sPct;
      targetCurrentCasinoPct = cPct;
    } else {
      matchTotalExcludingTarget = matchTotalExcludingTarget.plus(mPct);
      sessionTotalExcludingTarget = sessionTotalExcludingTarget.plus(sPct);
      casinoTotalExcludingTarget = casinoTotalExcludingTarget.plus(cPct);
    }
  }

  return {
    matchTotalAll: matchTotalAll.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    matchTotalExcludingTarget: matchTotalExcludingTarget.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    targetCurrentMatchPct: targetCurrentMatchPct.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    sessionTotalAll: sessionTotalAll.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    sessionTotalExcludingTarget: sessionTotalExcludingTarget.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    targetCurrentSessionPct: targetCurrentSessionPct.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    casinoTotalAll: casinoTotalAll.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    casinoTotalExcludingTarget: casinoTotalExcludingTarget.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    targetCurrentCasinoPct: targetCurrentCasinoPct.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
    activeChildCount,
  };
}

export async function getCommissionPolicyOverviewForActor(actor: AuthenticatedActor) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Players cannot access upline commission policies.",
      "प्लेयर के लिए कमीशन नीति उपलब्ध नहीं है।",
      "COMMISSION_FORBIDDEN"
    );
  }

  const actorCaps = await resolveActorCommissionCaps(prisma, actor.userId, actor.role);
  const directChildren = await prisma.user.findMany({
    where: { parentId: actor.userId, isArchived: false },
    orderBy: [{ createdAt: "asc" }],
    select: {
      id: true,
      username: true,
      fullName: true,
      role: true,
      status: true,
      entitlements: {
        where: { effectiveTo: null },
        orderBy: [{ effectiveFrom: "desc" }],
        take: 1,
        select: {
          id: true,
          matchCommPct: true,
          sessionCommPct: true,
          casinoCommPct: true,
          effectiveFrom: true,
        },
      },
      casinoCategoryConfigs: {
        where: { effectiveTo: null },
        orderBy: [{ gameCategory: "asc" }],
        select: {
          id: true,
          gameCategory: true,
          providerCode: true,
          casinoCommPct: true,
          effectiveFrom: true,
        },
      },
      children: {
        where: { isArchived: false, role: { not: "PLAYER" } },
        select: {
          id: true,
          entitlements: {
            where: { effectiveTo: null },
            orderBy: [{ effectiveFrom: "desc" }],
            take: 1,
            select: { matchCommPct: true, sessionCommPct: true, casinoCommPct: true },
          },
        },
      },
    },
  });

  let matchAllocated = ZERO_DECIMAL;
  let sessionAllocated = ZERO_DECIMAL;
  let casinoAllocated = ZERO_DECIMAL;

  const formattedChildren = directChildren.map((child) => {
    const isPlayer = child.role === "PLAYER";
    const ent = child.entitlements[0];
    const matchPct = isPlayer ? ZERO_DECIMAL : toMoneyDecimal(ent?.matchCommPct);
    const sessionPct = isPlayer ? ZERO_DECIMAL : toMoneyDecimal(ent?.sessionCommPct);
    const casinoPct = isPlayer ? ZERO_DECIMAL : toMoneyDecimal(ent?.casinoCommPct);

    if (!isPlayer) {
      matchAllocated = matchAllocated.plus(matchPct);
      sessionAllocated = sessionAllocated.plus(sessionPct);
      casinoAllocated = casinoAllocated.plus(casinoPct);
    }

    let downlineMatchSum = ZERO_DECIMAL;
    let downlineSessionSum = ZERO_DECIMAL;
    let downlineCasinoSum = ZERO_DECIMAL;
    for (const gc of child.children) {
      downlineMatchSum = downlineMatchSum.plus(toMoneyDecimal(gc.entitlements[0]?.matchCommPct));
      downlineSessionSum = downlineSessionSum.plus(toMoneyDecimal(gc.entitlements[0]?.sessionCommPct));
      downlineCasinoSum = downlineCasinoSum.plus(toMoneyDecimal(gc.entitlements[0]?.casinoCommPct));
    }

    return {
      id: child.id,
      username: child.username,
      fullName: child.fullName,
      role: child.role,
      status: child.status,
      matchCommPct: formatMoney(matchPct, 4),
      sessionCommPct: formatMoney(sessionPct, 4),
      casinoCommPct: formatMoney(casinoPct, 4),
      downlineMatchAllocatedPct: formatMoney(downlineMatchSum, 4),
      downlineSessionAllocatedPct: formatMoney(downlineSessionSum, 4),
      downlineCasinoAllocatedPct: formatMoney(downlineCasinoSum, 4),
      casinoCategoryConfigs: isPlayer
        ? []
        : child.casinoCategoryConfigs.map((cfg) => ({
            id: cfg.id,
            gameCategory: cfg.gameCategory,
            providerCode: cfg.providerCode,
            casinoCommPct: formatMoney(toMoneyDecimal(cfg.casinoCommPct), 4),
            effectiveFrom: cfg.effectiveFrom.toISOString(),
          })),
      canEdit: canConfigureDownlineCommission(actor.role) && !isPlayer,
      effectiveFrom: ent?.effectiveFrom.toISOString() ?? null,
    };
  });

  const matchRemaining = actorCaps.matchCommPct.minus(matchAllocated);
  const sessionRemaining = actorCaps.sessionCommPct.minus(sessionAllocated);
  const casinoRemaining = actorCaps.casinoCommPct.minus(casinoAllocated);

  const recentAuditLogs = await prisma.auditLog.findMany({
    where: {
      action: "COMMISSION_POLICY_UPDATED",
      ...(actor.role === "MASTER_ADMIN"
        ? {}
        : {
            OR: [{ actorUserId: actor.userId }, { targetId: actor.userId }],
          }),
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
      createdAt: true,
    },
  });

  return {
    metadata: COMMISSION_POLICY_METADATA,
    actor: {
      userId: actor.userId,
      role: actor.role,
      canConfigureDownline: canConfigureDownlineCommission(actor.role),
      matchCommCapPct: formatMoney(actorCaps.matchCommPct, 4),
      sessionCommCapPct: formatMoney(actorCaps.sessionCommPct, 4),
      casinoCommCapPct: formatMoney(actorCaps.casinoCommPct, 4),
      matchAllocatedPct: formatMoney(matchAllocated, 4),
      matchRemainingPct: formatMoney(matchRemaining.lt(0) ? ZERO_DECIMAL : matchRemaining, 4),
      sessionAllocatedPct: formatMoney(sessionAllocated, 4),
      sessionRemainingPct: formatMoney(sessionRemaining.lt(0) ? ZERO_DECIMAL : sessionRemaining, 4),
      casinoAllocatedPct: formatMoney(casinoAllocated, 4),
      casinoRemainingPct: formatMoney(casinoRemaining.lt(0) ? ZERO_DECIMAL : casinoRemaining, 4),
    },
    directChildren: formattedChildren,
    recentAuditLogs: recentAuditLogs.map((log) => ({
      id: log.id,
      actorUserId: log.actorUserId,
      actorRole: log.actorRole,
      targetId: log.targetId,
      beforeState: log.beforeState,
      afterState: log.afterState,
      createdAt: log.createdAt.toISOString(),
    })),
  };
}

export async function getUserCommissionPolicyDetailsForActor(
  actor: AuthenticatedActor,
  targetUserId: string
) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Players cannot access commission policy details.",
      "प्लेयर के लिए कमीशन नीति उपलब्ध नहीं है।",
      "COMMISSION_FORBIDDEN"
    );
  }
  if (!UUID_REGEX.test(targetUserId)) {
    throw new FinanceValidationError("Valid target userId UUID is required.", "मान्य यूज़र आईडी आवश्यक है।");
  }

  const allowed = targetUserId === actor.userId || (await canViewTargetUser(actor, targetUserId));
  if (!allowed) {
    throw new FinanceForbiddenError(
      "Cross-branch commission policy access is forbidden.",
      "अन्य branch की कमीशन नीति देखना मना है।",
      "BRANCH_FORBIDDEN"
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      username: true,
      fullName: true,
      role: true,
      parentId: true,
      status: true,
      entitlements: {
        orderBy: [{ effectiveFrom: "desc" }],
        take: 15,
        select: {
          id: true,
          matchCommPct: true,
          sessionCommPct: true,
          effectiveFrom: true,
          effectiveTo: true,
          configuredBy: true,
        },
      },
    },
  });

  if (!user) {
    throw new FinanceNotFoundError("Target user not found.", "यूज़र नहीं मिला।", "USER_NOT_FOUND");
  }

  const current = user.entitlements.find((e) => e.effectiveTo === null) ?? user.entitlements[0];
  return {
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      parentId: user.parentId,
      status: user.status,
    },
    current: {
      matchCommPct: user.role === "PLAYER" ? "0.0000" : formatMoney(toMoneyDecimal(current?.matchCommPct), 4),
      sessionCommPct: user.role === "PLAYER" ? "0.0000" : formatMoney(toMoneyDecimal(current?.sessionCommPct), 4),
      effectiveFrom: current?.effectiveFrom.toISOString() ?? null,
    },
    history: user.entitlements.map((e) => ({
      id: e.id,
      matchCommPct: formatMoney(toMoneyDecimal(e.matchCommPct), 4),
      sessionCommPct: formatMoney(toMoneyDecimal(e.sessionCommPct), 4),
      effectiveFrom: e.effectiveFrom.toISOString(),
      effectiveTo: e.effectiveTo?.toISOString() ?? null,
      configuredBy: e.configuredBy,
    })),
  };
}

export async function updateDirectChildCommissionPolicy(
  actor: AuthenticatedActor,
  targetUserId: string,
  input: { matchCommPct?: unknown; sessionCommPct?: unknown; casinoCommPct?: unknown; reason?: string | null },
  meta: RequestMeta
) {
  if (!canConfigureDownlineCommission(actor.role)) {
    throw new FinanceForbiddenError(
      `Role ${actor.role} cannot configure downline commission policies.`,
      `${actor.role} रोल डाउनलाइन कमीशन प्रतिशत नहीं बदल सकता।`,
      "COMMISSION_CONFIG_FORBIDDEN"
    );
  }
  if (!UUID_REGEX.test(targetUserId)) {
    throw new FinanceValidationError("Valid target userId UUID is required.", "मान्य यूज़र आईडी आवश्यक है।");
  }
  if (targetUserId === actor.userId) {
    throw new FinanceForbiddenError(
      "You cannot modify your own commission percentages.",
      "आप स्वयं का कमीशन प्रतिशत नहीं बदल सकते।",
      "SELF_COMMISSION_EDIT_FORBIDDEN"
    );
  }
  if (
    input.matchCommPct === undefined &&
    input.sessionCommPct === undefined &&
    input.casinoCommPct === undefined
  ) {
    throw new FinanceValidationError(
      "At least one of matchCommPct, sessionCommPct, or casinoCommPct must be provided.",
      "मैच, सेशन या कैसीनो कमीशन में से कम से कम एक मान आवश्यक है।"
    );
  }

  const parsedMatchPct =
    input.matchCommPct !== undefined
      ? parseCommissionPercentage(input.matchCommPct, "मैच कमीशन")
      : null;
  const parsedSessionPct =
    input.sessionCommPct !== undefined
      ? parseCommissionPercentage(input.sessionCommPct, "सेशन कमीशन")
      : null;
  const parsedCasinoPct =
    input.casinoCommPct !== undefined
      ? parseCommissionPercentage(input.casinoCommPct, "कैसीनो कमीशन")
      : null;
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
        "Player accounts have fixed 0% commission entitlement.",
        "प्लेयर अकाउंट का कमीशन 0% पर स्थिर रहता है।",
        "COMMISSION_PLAYER_FORBIDDEN"
      );
    }
    if (targetUser.parentId !== actorUser.id || targetUser.role !== expectedChildRole) {
      throw new FinanceForbiddenError(
        "Commission policies can only be configured for your direct child account.",
        "कमीशन नीति केवल आपके सीधे डायरेक्ट चाइल्ड अकाउंट के लिए सेट की जा सकती है।",
        "NOT_DIRECT_CHILD"
      );
    }
    if (actorUser.status !== "ACTIVE") {
      throw new AccountStatusError(
        "Your account status must be ACTIVE to update commission policies.",
        "कमीशन नीति अपडेट करने के लिए आपका अकाउंट ACTIVE होना चाहिए।"
      );
    }

    const actorCaps = await resolveActorCommissionCaps(tx, actorUser.id, actorUser.role);
    const actorPool = await resolveDirectChildrenCommissionPool(tx, actorUser.id, targetUser.id);
    const downlinePool = await resolveDirectChildrenCommissionPool(tx, targetUser.id);

    const newMatchPct = parsedMatchPct ?? actorPool.targetCurrentMatchPct;
    const newSessionPct = parsedSessionPct ?? actorPool.targetCurrentSessionPct;
    const newCasinoPct = parsedCasinoPct ?? actorPool.targetCurrentCasinoPct;

    if (parsedMatchPct !== null) {
      const newMatchAggregate = actorPool.matchTotalExcludingTarget.plus(newMatchPct);
      const isDownwardRemediation =
        actorPool.matchTotalAll.gt(actorCaps.matchCommPct) &&
        newMatchPct.lt(actorPool.targetCurrentMatchPct);

      if (
        newMatchPct.gt(actorCaps.matchCommPct) ||
        (newMatchAggregate.gt(actorCaps.matchCommPct) && !isDownwardRemediation)
      ) {
        const available = actorCaps.matchCommPct.minus(actorPool.matchTotalExcludingTarget);
        const maxAvailable = available.lt(0) ? ZERO_DECIMAL : available;
        throw new FinanceError(
          422,
          "COMMISSION_CAP_EXCEEDED",
          `Match Commission ${newMatchPct.toFixed(2)}% exceeds remaining pool capacity (max available: ${maxAvailable.toFixed(2)}%).`,
          `@${targetUser.username} को ${newMatchPct.toFixed(2)}% मैच कमीशन नहीं दिया जा सकता। अधिकतम उपलब्ध क्षमता: ${maxAvailable.toFixed(2)}%।`
        );
      }

      if (newMatchPct.lt(downlinePool.matchTotalAll)) {
        throw new FinanceError(
          422,
          "COMMISSION_DOWNLINE_EXCEEDS_NEW_CAP",
          `Cannot reduce Match Commission to ${newMatchPct.toFixed(2)}% because downline children hold ${downlinePool.matchTotalAll.toFixed(2)}%.`,
          `मैच कमीशन ${newMatchPct.toFixed(2)}% तक कम नहीं किया जा सकता क्योंकि डाउनलाइन के पास ${downlinePool.matchTotalAll.toFixed(2)}% आवंटित है।`
        );
      }
    }

    if (parsedSessionPct !== null) {
      const newSessionAggregate = actorPool.sessionTotalExcludingTarget.plus(newSessionPct);
      const isDownwardRemediation =
        actorPool.sessionTotalAll.gt(actorCaps.sessionCommPct) &&
        newSessionPct.lt(actorPool.targetCurrentSessionPct);

      if (
        newSessionPct.gt(actorCaps.sessionCommPct) ||
        (newSessionAggregate.gt(actorCaps.sessionCommPct) && !isDownwardRemediation)
      ) {
        const available = actorCaps.sessionCommPct.minus(actorPool.sessionTotalExcludingTarget);
        const maxAvailable = available.lt(0) ? ZERO_DECIMAL : available;
        throw new FinanceError(
          422,
          "COMMISSION_CAP_EXCEEDED",
          `Session Commission ${newSessionPct.toFixed(2)}% exceeds remaining pool capacity (max available: ${maxAvailable.toFixed(2)}%).`,
          `@${targetUser.username} को ${newSessionPct.toFixed(2)}% सेशन कमीशन नहीं दिया जा सकता। अधिकतम उपलब्ध क्षमता: ${maxAvailable.toFixed(2)}%।`
        );
      }

      if (newSessionPct.lt(downlinePool.sessionTotalAll)) {
        throw new FinanceError(
          422,
          "COMMISSION_DOWNLINE_EXCEEDS_NEW_CAP",
          `Cannot reduce Session Commission to ${newSessionPct.toFixed(2)}% because downline children hold ${downlinePool.sessionTotalAll.toFixed(2)}%.`,
          `सेशन कमीशन ${newSessionPct.toFixed(2)}% तक कम नहीं किया जा सकता क्योंकि डाउनलाइन के पास ${downlinePool.sessionTotalAll.toFixed(2)}% आवंटित है।`
        );
      }
    }

    if (parsedCasinoPct !== null) {
      const newCasinoAggregate = actorPool.casinoTotalExcludingTarget.plus(newCasinoPct);
      const isDownwardRemediation =
        actorPool.casinoTotalAll.gt(actorCaps.casinoCommPct) &&
        newCasinoPct.lt(actorPool.targetCurrentCasinoPct);

      if (
        newCasinoPct.gt(actorCaps.casinoCommPct) ||
        (newCasinoAggregate.gt(actorCaps.casinoCommPct) && !isDownwardRemediation)
      ) {
        const available = actorCaps.casinoCommPct.minus(actorPool.casinoTotalExcludingTarget);
        const maxAvailable = available.lt(0) ? ZERO_DECIMAL : available;
        throw new FinanceError(
          422,
          "COMMISSION_CAP_EXCEEDED",
          `Casino Commission ${newCasinoPct.toFixed(2)}% exceeds remaining pool capacity (max available: ${maxAvailable.toFixed(2)}%).`,
          `@${targetUser.username} को ${newCasinoPct.toFixed(2)}% कैसीनो कमीशन नहीं दिया जा सकता। अधिकतम उपलब्ध क्षमता: ${maxAvailable.toFixed(2)}%।`
        );
      }

      if (newCasinoPct.lt(downlinePool.casinoTotalAll)) {
        throw new FinanceError(
          422,
          "COMMISSION_DOWNLINE_EXCEEDS_NEW_CAP",
          `Cannot reduce Casino Commission to ${newCasinoPct.toFixed(2)}% because downline children hold ${downlinePool.casinoTotalAll.toFixed(2)}%.`,
          `कैसीनो कमीशन ${newCasinoPct.toFixed(2)}% तक कम नहीं किया जा सकता क्योंकि डाउनलाइन के पास ${downlinePool.casinoTotalAll.toFixed(2)}% आवंटित है।`
        );
      }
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
        plSharePct: currentEntitlement?.plSharePct ?? "0.0000",
        matchCommPct: newMatchPct.toFixed(4),
        sessionCommPct: newSessionPct.toFixed(4),
        casinoCommPct: newCasinoPct.toFixed(4),
        effectiveFrom: now,
        effectiveTo: null,
        configuredBy: actorUser.id,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: actorUser.id,
      actorRole: actorUser.role,
      action: "COMMISSION_POLICY_UPDATED",
      targetType: "USER_ENTITLEMENT",
      targetId: targetUser.id,
      beforeState: {
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        targetRole: targetUser.role,
        matchCommPct: actorPool.targetCurrentMatchPct.toFixed(4),
        sessionCommPct: actorPool.targetCurrentSessionPct.toFixed(4),
        casinoCommPct: actorPool.targetCurrentCasinoPct.toFixed(4),
      },
      afterState: {
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        targetRole: targetUser.role,
        matchCommPct: newMatchPct.toFixed(4),
        sessionCommPct: newSessionPct.toFixed(4),
        casinoCommPct: newCasinoPct.toFixed(4),
        reason,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    return {
      entitlementId: createdEntitlement.id,
      targetUser: {
        id: targetUser.id,
        username: targetUser.username,
        fullName: targetUser.fullName,
        role: targetUser.role,
      },
      matchCommPct: formatMoney(newMatchPct, 4),
      sessionCommPct: formatMoney(newSessionPct, 4),
      casinoCommPct: formatMoney(newCasinoPct, 4),
      effectiveFrom: createdEntitlement.effectiveFrom.toISOString(),
    };
  });
}

/**
 * Configures a category/provider-specific Casino Commission % for a direct child,
 * enforcing cumulative downline pool caps for that category.
 */
export async function updateDirectChildCasinoCategoryPolicy(
  actor: AuthenticatedActor,
  targetUserId: string,
  input: {
    gameCategory: string;
    providerCode?: string;
    casinoCommPct: unknown;
    reason?: string | null;
  },
  meta: RequestMeta
) {
  if (!canConfigureDownlineCommission(actor.role)) {
    throw new FinanceForbiddenError(
      `Role ${actor.role} cannot configure downline Casino category policies.`,
      `${actor.role} रोल कैसीनो श्रेणी कमीशन प्रतिशत नहीं बदल सकता।`,
      "COMMISSION_CONFIG_FORBIDDEN"
    );
  }
  if (!UUID_REGEX.test(targetUserId)) {
    throw new FinanceValidationError("Valid target userId UUID is required.", "मान्य यूज़र आईडी आवश्यक है।");
  }
  if (targetUserId === actor.userId) {
    throw new FinanceForbiddenError(
      "You cannot modify your own Casino category commission.",
      "आप स्वयं का कैसीनो श्रेणी कमीशन नहीं बदल सकते।",
      "SELF_COMMISSION_EDIT_FORBIDDEN"
    );
  }

  const gameCategory = input.gameCategory.trim().toUpperCase().slice(0, 64);
  if (!gameCategory) {
    throw new FinanceValidationError("gameCategory is required.", "कैसीनो गेम श्रेणी आवश्यक है।");
  }
  const providerCode = (input.providerCode?.trim() || "DEFAULT").toUpperCase().slice(0, 64);
  const newPct = parseCommissionPercentage(input.casinoCommPct, "कैसीनो श्रेणी कमीशन");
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
        select: { id: true, username: true, fullName: true, role: true, parentId: true, isArchived: true },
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
        "Player accounts have fixed 0% Casino commission.",
        "प्लेयर अकाउंट का कैसीनो कमीशन 0% पर स्थिर रहता है।",
        "COMMISSION_PLAYER_FORBIDDEN"
      );
    }
    if (targetUser.parentId !== actorUser.id || targetUser.role !== expectedChildRole) {
      throw new FinanceForbiddenError(
        "Casino category policies can only be configured for direct child accounts.",
        "कैसीनो श्रेणी नीति केवल डायरेक्ट चाइल्ड के लिए सेट की जा सकती है।",
        "NOT_DIRECT_CHILD"
      );
    }
    if (actorUser.status !== "ACTIVE") {
      throw new AccountStatusError(
        "Your account must be ACTIVE to update Casino category policies.",
        "कैसीनो श्रेणी नीति अपडेट करने के लिए आपका अकाउंट ACTIVE होना चाहिए।"
      );
    }

    // Resolve actor effective cap for this gameCategory (category config -> default casinoCommPct -> 100 for MASTER_ADMIN)
    let actorCap = HUNDRED_PCT;
    if (actorUser.role !== "MASTER_ADMIN") {
      const actorCatCfg = await tx.casinoGameCategoryConfig.findFirst({
        where: { userId: actorUser.id, gameCategory, effectiveTo: null },
        orderBy: [{ effectiveFrom: "desc" }],
      });
      if (actorCatCfg) {
        actorCap = toMoneyDecimal(actorCatCfg.casinoCommPct);
      } else {
        const actorCaps = await resolveActorCommissionCaps(tx, actorUser.id, actorUser.role);
        actorCap = actorCaps.casinoCommPct;
      }
    }

    const resolveEffectiveCategoryPct = async (uid: string): Promise<Decimal> => {
      const cfg = await tx.casinoGameCategoryConfig.findFirst({
        where: { userId: uid, gameCategory, effectiveTo: null },
        orderBy: [{ effectiveFrom: "desc" }],
      });
      if (cfg) return toMoneyDecimal(cfg.casinoCommPct);
      const ent = await tx.userEntitlement.findFirst({
        where: { userId: uid, effectiveTo: null },
        orderBy: [{ effectiveFrom: "desc" }],
        select: { casinoCommPct: true },
      });
      return toMoneyDecimal(ent?.casinoCommPct);
    };

    const actorChildren = await tx.user.findMany({
      where: { parentId: actorUser.id, isArchived: false, role: { not: "PLAYER" } },
      select: { id: true },
    });
    let otherChildrenSum = ZERO_DECIMAL;
    let previousPct = ZERO_DECIMAL;
    for (const c of actorChildren) {
      const p = await resolveEffectiveCategoryPct(c.id);
      if (c.id === targetUser.id) {
        previousPct = p;
      } else {
        otherChildrenSum = otherChildrenSum.plus(p);
      }
    }

    const newAggregate = otherChildrenSum.plus(newPct);
    if (newPct.gt(actorCap) || newAggregate.gt(actorCap)) {
      const available = actorCap.minus(otherChildrenSum);
      const maxAvailable = available.lt(0) ? ZERO_DECIMAL : available;
      throw new FinanceError(
        422,
        "COMMISSION_CAP_EXCEEDED",
        `Casino category (${gameCategory}) ${newPct.toFixed(2)}% exceeds remaining pool capacity (max available: ${maxAvailable.toFixed(2)}%).`,
        `@${targetUser.username} को ${gameCategory} श्रेणी में ${newPct.toFixed(2)}% नहीं दिया जा सकता। अधिकतम उपलब्ध क्षमता: ${maxAvailable.toFixed(2)}%।`
      );
    }

    const targetChildren = await tx.user.findMany({
      where: { parentId: targetUser.id, isArchived: false, role: { not: "PLAYER" } },
      select: { id: true },
    });
    let downlineSum = ZERO_DECIMAL;
    for (const gc of targetChildren) {
      downlineSum = downlineSum.plus(await resolveEffectiveCategoryPct(gc.id));
    }
    if (newPct.lt(downlineSum)) {
      throw new FinanceError(
        422,
        "COMMISSION_DOWNLINE_EXCEEDS_NEW_CAP",
        `Cannot reduce ${gameCategory} Casino commission to ${newPct.toFixed(2)}% because downline children hold ${downlineSum.toFixed(2)}%.`,
        `${gameCategory} कैसीनो कमीशन ${newPct.toFixed(2)}% तक कम नहीं किया जा सकता क्योंकि डाउनलाइन के पास ${downlineSum.toFixed(2)}% आवंटित है।`
      );
    }

    const now = new Date();
    await tx.casinoGameCategoryConfig.updateMany({
      where: { userId: targetUser.id, gameCategory, effectiveTo: null },
      data: { effectiveTo: now },
    });

    const created = await tx.casinoGameCategoryConfig.create({
      data: {
        userId: targetUser.id,
        gameCategory,
        providerCode,
        casinoCommPct: newPct.toFixed(4),
        effectiveFrom: now,
        effectiveTo: null,
        configuredBy: actorUser.id,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: actorUser.id,
      actorRole: actorUser.role,
      action: "CASINO_CATEGORY_POLICY_UPDATED",
      targetType: "CASINO_GAME_CATEGORY_CONFIG",
      targetId: targetUser.id,
      beforeState: {
        targetUserId: targetUser.id,
        gameCategory,
        casinoCommPct: previousPct.toFixed(4),
      },
      afterState: {
        targetUserId: targetUser.id,
        gameCategory,
        providerCode,
        casinoCommPct: newPct.toFixed(4),
        reason,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    return {
      configId: created.id,
      targetUser: {
        id: targetUser.id,
        username: targetUser.username,
        fullName: targetUser.fullName,
        role: targetUser.role,
      },
      gameCategory,
      providerCode,
      casinoCommPct: formatMoney(newPct, 4),
      effectiveFrom: created.effectiveFrom.toISOString(),
    };
  });
}
