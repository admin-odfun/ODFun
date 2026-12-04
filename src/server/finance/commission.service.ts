import { randomUUID } from "node:crypto";
import {
  Prisma,
  type BetStatus,
  type BetType,
  type CommissionSettlementStatus,
  type CommissionType,
  type LedgerBucket,
  type LedgerCategory,
  type UserRole,
} from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import type { AuthenticatedActor } from "@/server/auth/session";
import { ROLE_LEVEL } from "@/server/rbac/hierarchy";
import { FinanceForbiddenError, FinanceValidationError } from "./errors";
import { postBalancedLedgerTransaction, type LedgerPostingLineInput } from "./ledger.service";
import {
  ZERO_DECIMAL,
  formatMoney,
  generateTransactionRef,
  hashRequestPayload,
  toMoneyDecimal,
} from "./money";

const HUNDRED_PCT = new Decimal(100);

export interface CommissionSnapshotNode {
  userId: string;
  username: string;
  role: UserRole;
  entitlementId: string | null;
  grantedCommPct: string;
  retainedDifferentialPct: string;
}

export interface CanonicalCommissionSnapshot {
  version: "PHASE_6_COMMISSION_OPTION_A";
  playerId: string;
  commissionType: CommissionType;
  rootCeilingPct: string;
  chain: CommissionSnapshotNode[];
  policyVersionIds: string[];
  snapshotHash: string;
}

export interface CommissionBasisEvaluation {
  eligible: boolean;
  commissionType: CommissionType;
  basisAmount: Decimal;
  reason: string;
}

export interface CommissionStrategy {
  readonly commissionType: CommissionType;
  evaluateBasis(input: {
    betType: BetType;
    status: BetStatus;
    stake: Decimal;
    playerNetPl: Decimal | null;
  }): CommissionBasisEvaluation;
}

export const MatchCommissionStrategy: CommissionStrategy = {
  commissionType: "MATCH",
  evaluateBasis({ betType, status, playerNetPl }) {
    if (betType !== "MATCH") {
      return {
        eligible: false,
        commissionType: "MATCH",
        basisAmount: ZERO_DECIMAL,
        reason: "NOT_MATCH_BET",
      };
    }
    if (status !== "LOST") {
      return {
        eligible: false,
        commissionType: "MATCH",
        basisAmount: ZERO_DECIMAL,
        reason: `MATCH_BET_STATUS_${status}`,
      };
    }
    const netPl = playerNetPl ? playerNetPl.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN) : ZERO_DECIMAL;
    if (!netPl.lt(0)) {
      return {
        eligible: false,
        commissionType: "MATCH",
        basisAmount: ZERO_DECIMAL,
        reason: "NO_PLAYER_NET_LOSS",
      };
    }
    return {
      eligible: true,
      commissionType: "MATCH",
      basisAmount: netPl.abs().toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN),
      reason: "MATCH_LOSS_NET_LOSS_BASIS",
    };
  },
};

export const SessionCommissionStrategy: CommissionStrategy = {
  commissionType: "SESSION",
  evaluateBasis({ betType, status, stake }) {
    if (betType !== "SESSION") {
      return {
        eligible: false,
        commissionType: "SESSION",
        basisAmount: ZERO_DECIMAL,
        reason: "NOT_SESSION_BET",
      };
    }
    if (status !== "WON" && status !== "LOST") {
      return {
        eligible: false,
        commissionType: "SESSION",
        basisAmount: ZERO_DECIMAL,
        reason: `SESSION_BET_STATUS_${status}`,
      };
    }
    const stakeDec = stake.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
    if (!stakeDec.gt(0)) {
      return {
        eligible: false,
        commissionType: "SESSION",
        basisAmount: ZERO_DECIMAL,
        reason: "ZERO_STAKE",
      };
    }
    return {
      eligible: true,
      commissionType: "SESSION",
      basisAmount: stakeDec,
      reason: "SESSION_SETTLED_STAKE_BASIS",
    };
  },
};

export const CasinoCommissionStrategy: CommissionStrategy = {
  commissionType: "CASINO",
  evaluateBasis({ betType, status, stake }) {
    if (betType !== "CASINO") {
      return {
        eligible: false,
        commissionType: "CASINO",
        basisAmount: ZERO_DECIMAL,
        reason: "NOT_CASINO_BET",
      };
    }
    if (status !== "WON" && status !== "LOST") {
      return {
        eligible: false,
        commissionType: "CASINO",
        basisAmount: ZERO_DECIMAL,
        reason: `CASINO_BET_STATUS_${status}`,
      };
    }
    const stakeDec = stake.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
    if (!stakeDec.gt(0)) {
      return {
        eligible: false,
        commissionType: "CASINO",
        basisAmount: ZERO_DECIMAL,
        reason: "ZERO_STAKE",
      };
    }
    return {
      eligible: true,
      commissionType: "CASINO",
      basisAmount: stakeDec,
      reason: "CASINO_SETTLED_TURNOVER_STAKE_BASIS",
    };
  },
};

export function getCommissionStrategy(betType: BetType): CommissionStrategy {
  if (betType === "MATCH") return MatchCommissionStrategy;
  if (betType === "SESSION") return SessionCommissionStrategy;
  return CasinoCommissionStrategy;
}

export interface CalculatedCommissionHop {
  payerUserId: string;
  payerUsername: string;
  payerRole: UserRole;
  receiverUserId: string;
  receiverUsername: string;
  receiverRole: UserRole;
  receiverGrantedPct: Decimal;
  amount: Decimal;
}

export interface CalculatedCommissionDistribution {
  userId: string;
  username: string;
  role: UserRole;
  ratePct: Decimal;
  amount: Decimal;
}

/**
 * Pure differential commission math using Decimal.js ROUND_HALF_EVEN.
 * Pairwise hops:
 *   MASTER_ADMIN -> MASTER: basis * E_Master / 100
 *   MASTER -> SUPER_AGENT:  basis * E_SA / 100
 *   SUPER_AGENT -> AGENT:   basis * E_Agent / 100
 * Each user's net commission = (incoming from parent) - (outgoing to child),
 * guaranteeing SUM(credits) === SUM(debits) and zero rounding drift.
 */
export function calculateDifferentialCommission(
  chain: CommissionSnapshotNode[],
  basisAmount: Decimal
): {
  totalCommission: Decimal;
  hops: CalculatedCommissionHop[];
  distributions: CalculatedCommissionDistribution[];
} {
  const normalizedBasis = basisAmount.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  if (normalizedBasis.lte(0) || chain.length < 2) {
    return {
      totalCommission: ZERO_DECIMAL,
      hops: [],
      distributions: [],
    };
  }

  if (chain[0]?.role !== "MASTER_ADMIN") {
    throw new FinanceValidationError(
      "Invalid commission snapshot: chain must start at MASTER_ADMIN.",
      "अमान्य कमीशन स्नैपशॉट: पदानुक्रम श्रृंखला MASTER_ADMIN से शुरू होनी चाहिए।",
      "COMMISSION_SNAPSHOT_INVALID"
    );
  }

  const hops: CalculatedCommissionHop[] = [];
  const netByIndex = chain.map(() => ZERO_DECIMAL);
  const ratePctByIndex = chain.map(() => ZERO_DECIMAL);

  for (let i = 0; i < chain.length - 1; i++) {
    const parent = chain[i]!;
    const child = chain[i + 1]!;
    const childGrantedPct = toMoneyDecimal(child.grantedCommPct);

    if (childGrantedPct.lt(0) || childGrantedPct.gt(HUNDRED_PCT)) {
      throw new FinanceValidationError(
        `Invalid granted commission percentage ${childGrantedPct.toFixed(4)} in snapshot.`,
        "स्नैपशॉट में अमान्य कमीशन प्रतिशत पाया गया।",
        "COMMISSION_SNAPSHOT_INVALID"
      );
    }

    const hopAmount = normalizedBasis
      .mul(childGrantedPct)
      .div(HUNDRED_PCT)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);

    if (hopAmount.gt(0)) {
      hops.push({
        payerUserId: parent.userId,
        payerUsername: parent.username,
        payerRole: parent.role,
        receiverUserId: child.userId,
        receiverUsername: child.username,
        receiverRole: child.role,
        receiverGrantedPct: childGrantedPct,
        amount: hopAmount,
      });
    }

    netByIndex[i] = netByIndex[i]!.minus(hopAmount).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
    netByIndex[i + 1] = netByIndex[i + 1]!.plus(hopAmount).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);

    ratePctByIndex[i] = ratePctByIndex[i]!.minus(childGrantedPct).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
    ratePctByIndex[i + 1] = ratePctByIndex[i + 1]!.plus(childGrantedPct).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  }

  const totalCommission = hops.length > 0 ? hops[0]!.amount : ZERO_DECIMAL;
  const distributions: CalculatedCommissionDistribution[] = chain.map((node, idx) => ({
    userId: node.userId,
    username: node.username,
    role: node.role,
    ratePct: ratePctByIndex[idx]!,
    amount: netByIndex[idx]!,
  }));

  return {
    totalCommission,
    hops,
    distributions,
  };
}

/**
 * Captures an immutable Bet Placement Commission Snapshot (OPTION A)
 * for MATCH, SESSION, or CASINO bets, strictly separate from BetPlSnapshot.
 * For CASINO bets, resolves category-specific CasinoGameCategoryConfig first,
 * falling back to UserEntitlement.casinoCommPct.
 */
export async function captureBetCommissionSnapshot(
  tx: Prisma.TransactionClient,
  playerId: string,
  betType: BetType,
  gameCategory?: string | null
): Promise<CanonicalCommissionSnapshot | null> {
  if (betType !== "MATCH" && betType !== "SESSION" && betType !== "CASINO") {
    return null;
  }

  const commissionType: CommissionType =
    betType === "MATCH" ? "MATCH" : betType === "SESSION" ? "SESSION" : "CASINO";
  const ancestors: Array<{
    id: string;
    username: string;
    role: UserRole;
    parentId: string | null;
    isArchived: boolean;
  }> = [];

  let cursorUserId: string | null = playerId;
  const visited = new Set<string>();

  const player = await tx.user.findUnique({
    where: { id: playerId },
    select: { id: true, role: true, parentId: true, isArchived: true },
  });

  if (!player || player.role !== "PLAYER" || player.isArchived || !player.parentId) {
    throw new FinanceValidationError(
      "Bet placement requires an active PLAYER with a valid AGENT parent.",
      "बेट लगाने के लिए सक्रिय PLAYER और मान्य AGENT आवश्यक है।",
      "INVALID_BET_PLAYER"
    );
  }

  cursorUserId = player.parentId;
  while (cursorUserId) {
    if (visited.has(cursorUserId)) {
      throw new FinanceValidationError("Cycle detected in hierarchy.", "पदानुक्रम में त्रुटि पाई गई।");
    }
    visited.add(cursorUserId);

    const node: {
      id: string;
      username: string;
      role: UserRole;
      parentId: string | null;
      isArchived: boolean;
    } | null = await tx.user.findUnique({
      where: { id: cursorUserId },
      select: { id: true, username: true, role: true, parentId: true, isArchived: true },
    });

    if (!node || node.isArchived) {
      throw new FinanceValidationError(
        "Inactive or missing ancestor in player hierarchy.",
        "प्लेयर पदानुक्रम में अपूर्ण या निष्क्रिय अपलाइन पाया गया।"
      );
    }

    ancestors.push(node);
    cursorUserId = node.parentId;
  }

  ancestors.reverse();

  if (
    ancestors.length !== 4 ||
    ancestors[0]?.role !== "MASTER_ADMIN" ||
    ancestors[1]?.role !== "MASTER" ||
    ancestors[2]?.role !== "SUPER_AGENT" ||
    ancestors[3]?.role !== "AGENT"
  ) {
    throw new FinanceValidationError(
      "Player ancestor chain must be complete: MASTER_ADMIN -> MASTER -> SUPER_AGENT -> AGENT.",
      "प्लेयर की अपलाइन श्रृंखला पूर्ण होनी चाहिए: MASTER_ADMIN -> MASTER -> SUPER_AGENT -> AGENT।"
    );
  }

  const ancestorIds = ancestors.map((a) => a.id);
  const entitlements = await tx.userEntitlement.findMany({
    where: { userId: { in: ancestorIds }, effectiveTo: null },
    orderBy: [{ effectiveFrom: "desc" }],
  });

  const entitlementMap = new Map<string, (typeof entitlements)[number]>();
  for (const ent of entitlements) {
    if (!entitlementMap.has(ent.userId)) {
      entitlementMap.set(ent.userId, ent);
    }
  }

  const normalizedCategory = gameCategory?.trim().toUpperCase() || null;
  const casinoCategoryMap = new Map<string, Decimal>();
  if (commissionType === "CASINO" && normalizedCategory) {
    const catConfigs = await tx.casinoGameCategoryConfig.findMany({
      where: {
        userId: { in: ancestorIds },
        gameCategory: normalizedCategory,
        effectiveTo: null,
      },
      orderBy: [{ effectiveFrom: "desc" }],
    });
    for (const cfg of catConfigs) {
      if (!casinoCategoryMap.has(cfg.userId)) {
        casinoCategoryMap.set(cfg.userId, toMoneyDecimal(cfg.casinoCommPct));
      }
    }
  }

  const grantedList = ancestors.map((node) => {
    if (node.role === "MASTER_ADMIN") {
      return HUNDRED_PCT;
    }
    if (commissionType === "CASINO") {
      const catPct = casinoCategoryMap.get(node.id);
      if (catPct !== undefined) {
        return catPct.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
      }
      const ent = entitlementMap.get(node.id);
      return toMoneyDecimal(ent?.casinoCommPct).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
    }
    const ent = entitlementMap.get(node.id);
    const rawPct = commissionType === "MATCH" ? ent?.matchCommPct : ent?.sessionCommPct;
    return toMoneyDecimal(rawPct).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  });

  // Enforce hierarchy cap invariant: 0 <= child <= parent <= 100
  for (let i = 1; i < grantedList.length; i++) {
    if (grantedList[i]!.gt(grantedList[i - 1]!)) {
      throw new FinanceValidationError(
        `Invalid commission chain at bet placement: ${ancestors[i]!.username} (${grantedList[i]!.toFixed(4)}%) exceeds parent (${grantedList[i - 1]!.toFixed(4)}%).`,
        "अपलाइन कमीशन श्रृंखला में असंगति पाई गई।"
      );
    }
  }

  const chain: CommissionSnapshotNode[] = ancestors.map((node, idx) => {
    const granted = grantedList[idx]!;
    const childGranted = idx < ancestors.length - 1 ? grantedList[idx + 1]! : ZERO_DECIMAL;
    const retained =
      node.role === "MASTER_ADMIN"
        ? granted.minus(childGranted)
        : granted.minus(childGranted);

    return {
      userId: node.id,
      username: node.username,
      role: node.role,
      entitlementId: entitlementMap.get(node.id)?.id ?? null,
      grantedCommPct: granted.toFixed(4),
      retainedDifferentialPct: retained.toFixed(4),
    };
  });

  const policyVersionIds = chain
    .map((n) => n.entitlementId)
    .filter((id): id is string => Boolean(id));

  const snapshotPayload = {
    version: "PHASE_6_COMMISSION_OPTION_A" as const,
    playerId,
    commissionType,
    rootCeilingPct: HUNDRED_PCT.toFixed(4),
    chain,
    policyVersionIds,
  };

  return {
    ...snapshotPayload,
    snapshotHash: hashRequestPayload(snapshotPayload),
  };
}

/**
 * Processes Match or Session Commission for a single settled bet inside the settlement transaction.
 * Strictly isolated from P&L Settlement: creates its own FinancialTransaction and CommissionSettlement.
 */
export async function processBetCommissionInTx(
  tx: Prisma.TransactionClient,
  params: {
    actorUserId: string;
    actorRole: UserRole;
    marketSettlementId: string;
    settlementKey: string;
    bet: {
      id: string;
      betRef: string;
      betType: BetType;
      status: BetStatus;
      stake: Prisma.Decimal;
      playerNetPl: Prisma.Decimal | null;
      commissionSnapshot: {
        id: string;
        commissionType: CommissionType;
        chain: Prisma.JsonValue;
      } | null;
    };
    commRunningMap: Map<string, Decimal>;
  }
): Promise<{
  created: boolean;
  commissionType: CommissionType | null;
  status: CommissionSettlementStatus | null;
  totalCommission: string;
}> {
  const { bet } = params;
  if (bet.betType !== "MATCH" && bet.betType !== "SESSION" && bet.betType !== "CASINO") {
    return { created: false, commissionType: null, status: null, totalCommission: "0.0000" };
  }

  const strategy = getCommissionStrategy(bet.betType);
  const existing = await tx.commissionSettlement.findUnique({
    where: {
      betId_commissionType: {
        betId: bet.id,
        commissionType: strategy.commissionType,
      },
    },
    select: { id: true },
  });

  if (existing) {
    return { created: false, commissionType: strategy.commissionType, status: null, totalCommission: "0.0000" };
  }

  const evalResult = strategy.evaluateBasis({
    betType: bet.betType,
    status: bet.status,
    stake: toMoneyDecimal(bet.stake),
    playerNetPl: bet.playerNetPl ? toMoneyDecimal(bet.playerNetPl) : null,
  });

  const settlementRef = generateTransactionRef("COMM");
  const commissionSettlementId = randomUUID();

  if (!evalResult.eligible || evalResult.basisAmount.lte(0) || !bet.commissionSnapshot) {
    await tx.commissionSettlement.create({
      data: {
        id: commissionSettlementId,
        settlementRef,
        betId: bet.id,
        commissionType: strategy.commissionType,
        marketSettlementId: params.marketSettlementId,
        financialTransactionId: null,
        basisAmount: evalResult.basisAmount.toFixed(4),
        totalCommission: "0.0000",
        status: "ZERO_NOOP",
        settledBy: params.actorUserId,
      },
    });
    return {
      created: true,
      commissionType: strategy.commissionType,
      status: "ZERO_NOOP",
      totalCommission: "0.0000",
    };
  }

  const chain = bet.commissionSnapshot.chain as unknown as CommissionSnapshotNode[];
  const calc = calculateDifferentialCommission(chain, evalResult.basisAmount);

  if (calc.hops.length === 0 || calc.totalCommission.lte(0)) {
    await tx.commissionSettlement.create({
      data: {
        id: commissionSettlementId,
        settlementRef,
        betId: bet.id,
        commissionType: strategy.commissionType,
        marketSettlementId: params.marketSettlementId,
        financialTransactionId: null,
        basisAmount: evalResult.basisAmount.toFixed(4),
        totalCommission: "0.0000",
        status: "ZERO_NOOP",
        settledBy: params.actorUserId,
      },
    });
    return {
      created: true,
      commissionType: strategy.commissionType,
      status: "ZERO_NOOP",
      totalCommission: "0.0000",
    };
  }

  const bucket: LedgerBucket =
    strategy.commissionType === "MATCH"
      ? "MATCH_COMM"
      : strategy.commissionType === "SESSION"
        ? "SESSION_COMM"
        : "CASINO_COMM";
  const category: LedgerCategory =
    strategy.commissionType === "MATCH"
      ? "MATCH_COMMISSION"
      : strategy.commissionType === "SESSION"
        ? "SESSION_COMMISSION"
        : "CASINO_COMMISSION";

  const ledgerLines: LedgerPostingLineInput[] = [];
  for (const hop of calc.hops) {
    const payerKey = `${hop.payerUserId}:${bucket}`;
    const payerAfter = (params.commRunningMap.get(payerKey) ?? ZERO_DECIMAL).minus(hop.amount);
    params.commRunningMap.set(payerKey, payerAfter);

    const receiverKey = `${hop.receiverUserId}:${bucket}`;
    const receiverAfter = (params.commRunningMap.get(receiverKey) ?? ZERO_DECIMAL).plus(hop.amount);
    params.commRunningMap.set(receiverKey, receiverAfter);

    ledgerLines.push(
      {
        accountScope: "USER",
        accountUserId: hop.payerUserId,
        counterpartyUserId: hop.receiverUserId,
        direction: "DEBIT",
        bucket,
        amount: hop.amount,
        bucketBalanceAfter: payerAfter,
      },
      {
        accountScope: "USER",
        accountUserId: hop.receiverUserId,
        counterpartyUserId: hop.payerUserId,
        direction: "CREDIT",
        bucket,
        amount: hop.amount,
        bucketBalanceAfter: receiverAfter,
      }
    );
  }

  const commTx = await postBalancedLedgerTransaction(tx, {
    transactionRef: generateTransactionRef("COM"),
    category,
    referenceType: "COMMISSION_SETTLEMENT",
    referenceId: commissionSettlementId,
    description: `${strategy.commissionType} Commission for bet ${bet.betRef} (basis ${evalResult.basisAmount.toFixed(4)})`,
    idempotencyKey: `COMM:${params.settlementKey}:${bet.id}:${strategy.commissionType}`,
    createdBy: params.actorUserId,
    lines: ledgerLines,
  });

  await tx.commissionSettlement.create({
    data: {
      id: commissionSettlementId,
      settlementRef,
      betId: bet.id,
      commissionType: strategy.commissionType,
      marketSettlementId: params.marketSettlementId,
      financialTransactionId: commTx.transaction.id,
      basisAmount: evalResult.basisAmount.toFixed(4),
      totalCommission: calc.totalCommission.toFixed(4),
      status: "POSTED",
      settledBy: params.actorUserId,
    },
  });

  for (const dist of calc.distributions) {
    await tx.commissionDistribution.create({
      data: {
        betId: bet.id,
        commissionSettlementId,
        commissionType: strategy.commissionType,
        beneficiaryUserId: dist.userId,
        role: dist.role,
        ratePct: dist.ratePct.toFixed(4),
        basisAmount: evalResult.basisAmount.toFixed(4),
        commissionAmount: dist.amount.toFixed(4),
      },
    });
  }

  for (const hop of calc.hops) {
    const deltaNegated = hop.amount.negated().toFixed(4);
    await tx.parentChildBalance.upsert({
      where: {
        parentUserId_childUserId: {
          parentUserId: hop.payerUserId,
          childUserId: hop.receiverUserId,
        },
      },
      create: {
        parentUserId: hop.payerUserId,
        childUserId: hop.receiverUserId,
        ...(strategy.commissionType === "MATCH"
          ? { matchCommNet: deltaNegated }
          : strategy.commissionType === "SESSION"
            ? { sessionCommNet: deltaNegated }
            : { casinoCommNet: deltaNegated }),
      },
      update: {
        ...(strategy.commissionType === "MATCH"
          ? { matchCommNet: { increment: deltaNegated } }
          : strategy.commissionType === "SESSION"
            ? { sessionCommNet: { increment: deltaNegated } }
            : { casinoCommNet: { increment: deltaNegated } }),
      },
    });
  }

  await recordAuditLog(tx, {
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    action: "COMMISSION_SETTLEMENT_POSTED",
    targetType: "COMMISSION_SETTLEMENT",
    targetId: commissionSettlementId,
    afterState: {
      settlementRef,
      betId: bet.id,
      betRef: bet.betRef,
      commissionType: strategy.commissionType,
      basisAmount: evalResult.basisAmount.toFixed(4),
      totalCommission: calc.totalCommission.toFixed(4),
    },
  });

  return {
    created: true,
    commissionType: strategy.commissionType,
    status: "POSTED",
    totalCommission: calc.totalCommission.toFixed(4),
  };
}

export interface CommissionStatementQuery {
  commissionType?: CommissionType;
  status?: CommissionSettlementStatus;
  marketId?: string;
  playerId?: string;
  gameCategory?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export async function queryCommissionStatementsForActor(
  actor: AuthenticatedActor,
  query: CommissionStatementQuery = {}
) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Players cannot view upline commission statements.",
      "प्लेयर के लिए कमीशन विवरण उपलब्ध नहीं है।",
      "COMMISSION_FORBIDDEN"
    );
  }

  const page = Math.max(1, Number(query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25)));
  const skip = (page - 1) * limit;

  let scopedUserIds: string[] | null = null;
  if (actor.role !== "MASTER_ADMIN") {
    const paths = await prisma.userHierarchyPath.findMany({
      where: { ancestorId: actor.userId },
      select: { descendantId: true },
    });
    scopedUserIds = Array.from(new Set([actor.userId, ...paths.map((p) => p.descendantId)]));
  }

  const settledAtFilter: Prisma.DateTimeFilter = {};
  if (query.from) {
    const d = new Date(query.from);
    if (!Number.isNaN(d.getTime())) settledAtFilter.gte = d;
  }
  if (query.to) {
    const d = new Date(query.to);
    if (!Number.isNaN(d.getTime())) settledAtFilter.lte = d;
  }

  const where: Prisma.CommissionSettlementWhereInput = {
    ...(query.commissionType ? { commissionType: query.commissionType } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(Object.keys(settledAtFilter).length > 0 ? { settledAt: settledAtFilter } : {}),
    ...(query.marketId || query.playerId || query.gameCategory
      ? {
          bet: {
            ...(query.marketId ? { marketId: query.marketId } : {}),
            ...(query.playerId ? { playerId: query.playerId } : {}),
            ...(query.gameCategory
              ? {
                  market: {
                    sportOrCategory: {
                      equals: query.gameCategory.trim(),
                      mode: "insensitive",
                    },
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(scopedUserIds
      ? {
          distributions: {
            some: {
              beneficiaryUserId: { in: scopedUserIds },
            },
          },
        }
      : {}),
  };

  const [total, settlements, matchAgg, sessionAgg, casinoAgg, reversedCount] = await Promise.all([
    prisma.commissionSettlement.count({ where }),
    prisma.commissionSettlement.findMany({
      where,
      orderBy: [{ settledAt: "desc" }],
      skip,
      take: limit,
      include: {
        bet: {
          select: {
            id: true,
            betRef: true,
            betType: true,
            status: true,
            stake: true,
            playerNetPl: true,
            player: { select: { id: true, username: true, fullName: true } },
            market: { select: { id: true, eventName: true, marketType: true } },
          },
        },
        financialTransaction: {
          select: {
            id: true,
            transactionRef: true,
            status: true,
            reversedByTransaction: {
              select: { id: true, transactionRef: true, createdAt: true },
            },
          },
        },
        distributions: {
          where: scopedUserIds ? { beneficiaryUserId: { in: scopedUserIds } } : undefined,
          orderBy: [{ role: "asc" }],
          include: {
            beneficiary: { select: { id: true, username: true, fullName: true, role: true } },
          },
        },
      },
    }),
    prisma.commissionDistribution.aggregate({
      where: {
        commissionType: "MATCH",
        commissionSettlement: { status: "POSTED" },
        beneficiaryUserId: actor.userId,
      },
      _sum: { commissionAmount: true },
    }),
    prisma.commissionDistribution.aggregate({
      where: {
        commissionType: "SESSION",
        commissionSettlement: { status: "POSTED" },
        beneficiaryUserId: actor.userId,
      },
      _sum: { commissionAmount: true },
    }),
    prisma.commissionDistribution.aggregate({
      where: {
        commissionType: "CASINO",
        commissionSettlement: { status: "POSTED" },
        beneficiaryUserId: actor.userId,
      },
      _sum: { commissionAmount: true },
    }),
    prisma.commissionSettlement.count({
      where: {
        ...where,
        status: "REVERSED",
      },
    }),
  ]);

  const roleOrder = ROLE_LEVEL;

  return {
    summary: {
      actorMatchCommissionNet: formatMoney(toMoneyDecimal(matchAgg._sum.commissionAmount), 4),
      actorSessionCommissionNet: formatMoney(toMoneyDecimal(sessionAgg._sum.commissionAmount), 4),
      actorCasinoCommissionNet: formatMoney(toMoneyDecimal(casinoAgg._sum.commissionAmount), 4),
      actorTotalCommissionNet: formatMoney(
        toMoneyDecimal(matchAgg._sum.commissionAmount)
          .plus(toMoneyDecimal(sessionAgg._sum.commissionAmount))
          .plus(toMoneyDecimal(casinoAgg._sum.commissionAmount)),
        4
      ),
      reversedSettlementCount: reversedCount,
    },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    items: settlements.map((s) => ({
      id: s.id,
      settlementRef: s.settlementRef,
      commissionType: s.commissionType,
      status: s.status,
      basisAmount: formatMoney(toMoneyDecimal(s.basisAmount), 4),
      totalCommission: formatMoney(toMoneyDecimal(s.totalCommission), 4),
      settledAt: s.settledAt.toISOString(),
      bet: {
        id: s.bet.id,
        betRef: s.bet.betRef,
        betType: s.bet.betType,
        status: s.bet.status,
        stake: formatMoney(toMoneyDecimal(s.bet.stake), 4),
        playerNetPl: s.bet.playerNetPl ? formatMoney(toMoneyDecimal(s.bet.playerNetPl), 4) : null,
        player: s.bet.player,
        market: s.bet.market,
      },
      financialTransaction: s.financialTransaction
        ? {
            id: s.financialTransaction.id,
            transactionRef: s.financialTransaction.transactionRef,
            status: s.financialTransaction.status,
            reversedByTransaction: s.financialTransaction.reversedByTransaction
              ? {
                  id: s.financialTransaction.reversedByTransaction.id,
                  transactionRef: s.financialTransaction.reversedByTransaction.transactionRef,
                  createdAt: s.financialTransaction.reversedByTransaction.createdAt.toISOString(),
                }
              : null,
          }
        : null,
      distributions: [...s.distributions]
        .sort((a, b) => roleOrder[b.role] - roleOrder[a.role])
        .map((d) => ({
          id: d.id,
          beneficiaryUserId: d.beneficiaryUserId,
          beneficiaryUsername: d.beneficiary.username,
          beneficiaryFullName: d.beneficiary.fullName,
          role: d.role,
          ratePct: formatMoney(toMoneyDecimal(d.ratePct), 4),
          basisAmount: formatMoney(toMoneyDecimal(d.basisAmount), 4),
          commissionAmount: formatMoney(toMoneyDecimal(d.commissionAmount), 4),
        })),
    })),
  };
}
