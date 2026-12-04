import { randomUUID } from "node:crypto";
import {
  Prisma,
  type BetSide,
  type BetStatus,
  type BetType,
  type MarketStatus,
  type MarketType,
  type PLSettlementStatus,
  type UserRole,
} from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import {
  canViewTargetUser,
  DIRECT_CHILD_ROLE,
  ROLE_LEVEL,
} from "@/server/rbac/hierarchy";
import {
  AccountStatusError,
  FinanceConflictError,
  FinanceError,
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
  InsufficientBalanceError,
} from "./errors";
import {
  ZERO_DECIMAL,
  formatMoney,
  generateTransactionRef,
  hashRequestPayload,
  parsePositiveMoney,
  toMoneyDecimal,
} from "./money";
import {
  lockAccountsForUsers,
  postBalancedLedgerTransaction,
  type LedgerPostingLineInput,
} from "./ledger.service";
import { PL_POLICY_METADATA } from "./pl-share.service";
import {
  captureBetCommissionSnapshot,
  processBetCommissionInTx,
  type CommissionSnapshotNode,
} from "./commission.service";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HUNDRED_PCT = new Decimal(100);
const ONE_DECIMAL = new Decimal(1);

export interface SnapshotChainNode {
  userId: string;
  username: string;
  role: UserRole;
  entitlementId: string | null;
  grantedPlSharePct: string;
  retainedDifferentialPct: string;
}

export interface CanonicalPlacementSnapshot {
  version: "PHASE_4_4_OPTION_A";
  playerId: string;
  rootCeilingPct: string;
  chain: SnapshotChainNode[];
  policyVersionIds: string[];
  snapshotHash: string;
}

export interface CalculatedPlDistributionItem {
  userId: string;
  username: string;
  role: UserRole;
  cumulativePct: Decimal;
  retainedDifferentialPct: Decimal;
  amount: Decimal;
}

/**
 * Computes pure differential P&L distribution across the immutable placement snapshot chain.
 * Zero float arithmetic: Decimal.js ROUND_HALF_EVEN with any sub-cent residual assigned
 * deterministically to MASTER_ADMIN (index 0) so SUM(amounts) === -playerNetPl strictly.
 */
export function calculateDifferentialPlDistribution(
  chain: SnapshotChainNode[],
  playerNetPl: Decimal
): {
  uplinePoolAmount: Decimal;
  totalDistributed: Decimal;
  items: CalculatedPlDistributionItem[];
} {
  const normalizedNetPl = playerNetPl.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  if (normalizedNetPl.eq(0)) {
    return {
      uplinePoolAmount: ZERO_DECIMAL,
      totalDistributed: ZERO_DECIMAL,
      items: [],
    };
  }

  if (chain.length === 0 || chain[0]?.role !== "MASTER_ADMIN") {
    throw new FinanceValidationError(
      "Invalid P&L hierarchy snapshot: chain must start at MASTER_ADMIN.",
      "अमान्य P&L स्नैपशॉट: पदानुक्रम श्रृंखला MASTER_ADMIN से शुरू होनी चाहिए।",
      "PL_SNAPSHOT_INVALID"
    );
  }

  let totalRetainedPct = ZERO_DECIMAL;
  for (const node of chain) {
    const pct = toMoneyDecimal(node.retainedDifferentialPct);
    if (pct.lt(0) || pct.gt(HUNDRED_PCT)) {
      throw new FinanceValidationError(
        `Invalid retained differential percentage ${pct.toFixed(4)} in snapshot.`,
        "स्नैपशॉट में अमान्य P&L प्रतिशत पाया गया।",
        "PL_SNAPSHOT_INVALID"
      );
    }
    totalRetainedPct = totalRetainedPct.plus(pct);
  }

  if (!totalRetainedPct.eq(HUNDRED_PCT)) {
    throw new FinanceValidationError(
      `Snapshot differential percentages must sum to 100.0000%, got ${totalRetainedPct.toFixed(4)}%.`,
      "स्नैपशॉट के अंतर प्रतिशतों का योग 100.0000% होना चाहिए।",
      "PL_SNAPSHOT_INVALID"
    );
  }

  const uplinePoolAmount = normalizedNetPl.negated().toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  const nonRootItems: CalculatedPlDistributionItem[] = [];
  let nonRootSum = ZERO_DECIMAL;

  for (let i = 1; i < chain.length; i++) {
    const node = chain[i]!;
    const cumulativePct = toMoneyDecimal(node.grantedPlSharePct);
    const retainedPct = toMoneyDecimal(node.retainedDifferentialPct);
    const amount = uplinePoolAmount
      .mul(retainedPct)
      .div(HUNDRED_PCT)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);

    nonRootSum = nonRootSum.plus(amount);
    nonRootItems.push({
      userId: node.userId,
      username: node.username,
      role: node.role,
      cumulativePct,
      retainedDifferentialPct: retainedPct,
      amount,
    });
  }

  // Confirmed (A2): Assign any 0.0001 rounding residual to MASTER_ADMIN so 100% equals exact upline pool
  const rootNode = chain[0]!;
  const rootAmount = uplinePoolAmount.minus(nonRootSum).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  const items: CalculatedPlDistributionItem[] = [
    {
      userId: rootNode.userId,
      username: rootNode.username,
      role: rootNode.role,
      cumulativePct: toMoneyDecimal(rootNode.grantedPlSharePct),
      retainedDifferentialPct: toMoneyDecimal(rootNode.retainedDifferentialPct),
      amount: rootAmount,
    },
    ...nonRootItems,
  ];

  let verifyTotal = ZERO_DECIMAL;
  for (const item of items) {
    verifyTotal = verifyTotal.plus(item.amount);
  }

  if (!verifyTotal.eq(uplinePoolAmount)) {
    throw new FinanceValidationError(
      `P&L distribution sum mismatch: ${verifyTotal.toFixed(4)} != ${uplinePoolAmount.toFixed(4)}.`,
      "P&L वितरण योग मिलान त्रुटि।",
      "PL_DISTRIBUTION_CONSERVATION_ERROR"
    );
  }

  return {
    uplinePoolAmount,
    totalDistributed: verifyTotal,
    items,
  };
}

/**
 * Captures an immutable OPTION A snapshot of the Player's exact upward chain and effective
 * P&L percentages at bet placement time.
 */
export async function captureBetPlacementSnapshot(
  tx: Prisma.TransactionClient,
  playerId: string
): Promise<CanonicalPlacementSnapshot> {
  const player = await tx.user.findUnique({
    where: { id: playerId },
    select: { id: true, role: true, status: true, isArchived: true, parentId: true },
  });

  if (!player || player.isArchived || player.role !== "PLAYER") {
    throw new FinanceForbiddenError(
      "Only active PLAYER accounts may place bets with P&L snapshots.",
      "केवल सक्रिय PLAYER अकाउंट ही बेट लगा सकते हैं।",
      "PLAYER_ONLY_BET_FORBIDDEN"
    );
  }

  const paths = await tx.userHierarchyPath.findMany({
    where: { descendantId: player.id, depth: { gt: 0 } },
    orderBy: [{ depth: "desc" }],
    select: {
      depth: true,
      ancestor: {
        select: {
          id: true,
          username: true,
          role: true,
          parentId: true,
          isArchived: true,
          entitlements: {
            where: { effectiveTo: null },
            orderBy: [{ effectiveFrom: "desc" }],
            take: 1,
            select: { id: true, plSharePct: true },
          },
        },
      },
    },
  });

  if (paths.length === 0) {
    throw new FinanceValidationError(
      "Missing hierarchy ancestor chain for player.",
      "खिलाड़ी की पदानुक्रम श्रृंखला नहीं मिली।",
      "PL_HIERARCHY_MISSING"
    );
  }

  const ancestors = paths.map((p) => p.ancestor);
  if (ancestors[0]?.role !== "MASTER_ADMIN" || ancestors[0]?.isArchived) {
    throw new FinanceValidationError(
      "Invalid ancestor root: player hierarchy must originate from active MASTER_ADMIN.",
      "अमान्य पदानुक्रम जड़: MASTER_ADMIN से जुड़ाव आवश्यक है।",
      "PL_HIERARCHY_INVALID"
    );
  }

  for (let i = 0; i < ancestors.length - 1; i++) {
    const upper = ancestors[i]!;
    const lower = ancestors[i + 1]!;
    if (lower.isArchived || lower.parentId !== upper.id || DIRECT_CHILD_ROLE[upper.role] !== lower.role) {
      throw new FinanceValidationError(
        "Corrupt or incomplete hierarchy chain detected at bet placement.",
        "बेट प्लेसमेंट पर अधूरा पदानुक्रम पाया गया।",
        "PL_HIERARCHY_INVALID"
      );
    }
  }

  const lastUpline = ancestors[ancestors.length - 1]!;
  if (player.parentId !== lastUpline.id || DIRECT_CHILD_ROLE[lastUpline.role] !== "PLAYER") {
    throw new FinanceValidationError(
      "Player direct parent mismatch in hierarchy chain.",
      "खिलाड़ी का डायरेक्ट पेरेंट पदानुक्रम से मेल नहीं खाता।",
      "PL_HIERARCHY_INVALID"
    );
  }

  const grantedDecimals = ancestors.map((anc) =>
    anc.role === "MASTER_ADMIN"
      ? HUNDRED_PCT
      : toMoneyDecimal(anc.entitlements[0]?.plSharePct ?? 0)
  );

  for (let i = 0; i < grantedDecimals.length - 1; i++) {
    if (grantedDecimals[i + 1]!.gt(grantedDecimals[i]!)) {
      throw new FinanceValidationError(
        "Hierarchy P&L cap invariant violated along player branch; bet blocked safely.",
        "पदानुक्रम P&L सीमा अमान्य होने के कारण बेट रोकी गई।",
        "PL_HIERARCHY_CAP_CORRUPT"
      );
    }
  }

  const chain: SnapshotChainNode[] = [];
  const policyVersionIds: string[] = [];

  for (let i = 0; i < ancestors.length; i++) {
    const anc = ancestors[i]!;
    const granted = grantedDecimals[i]!;
    const nextGranted = i < ancestors.length - 1 ? grantedDecimals[i + 1]! : ZERO_DECIMAL;
    const retained = granted.minus(nextGranted).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
    const entId = anc.role === "MASTER_ADMIN" ? null : (anc.entitlements[0]?.id ?? null);
    if (entId) {
      policyVersionIds.push(entId);
    }
    chain.push({
      userId: anc.id,
      username: anc.username,
      role: anc.role,
      entitlementId: entId,
      grantedPlSharePct: granted.toFixed(4),
      retainedDifferentialPct: retained.toFixed(4),
    });
  }

  const payloadForHash = {
    version: "PHASE_4_4_OPTION_A" as const,
    playerId: player.id,
    rootCeilingPct: HUNDRED_PCT.toFixed(4),
    chain,
    policyVersionIds,
  };
  const snapshotHash = hashRequestPayload(payloadForHash);

  return {
    ...payloadForHash,
    snapshotHash,
  };
}

function verifyStoredSnapshotIntegrity(
  bet: { id: string; playerId: string; entitlementSnapshot: Prisma.JsonValue | null },
  snapshotRow: {
    betId: string;
    playerId: string;
    rootCeilingPct: Prisma.Decimal;
    chain: Prisma.JsonValue;
    policyVersionIds: Prisma.JsonValue;
    snapshotHash: string;
  } | null
): CanonicalPlacementSnapshot {
  if (!snapshotRow || !bet.entitlementSnapshot) {
    throw new FinanceValidationError(
      `Missing immutable bet placement P&L snapshot for bet ${bet.id}. Settlement aborted without fallback.`,
      `बेट ${bet.id} का प्लेसमेंट P&L स्नैपशॉट उपलब्ध नहीं है। सेटलमेंट सुरक्षित रूप से रोका गया।`,
      "PL_SNAPSHOT_MISSING"
    );
  }

  const chain = snapshotRow.chain as unknown as SnapshotChainNode[];
  const policyVersionIds = snapshotRow.policyVersionIds as unknown as string[];
  const rootCeilingStr = toMoneyDecimal(snapshotRow.rootCeilingPct).toFixed(4);

  if (!Array.isArray(chain) || chain.length === 0 || snapshotRow.playerId !== bet.playerId) {
    throw new FinanceValidationError(
      `Invalid snapshot structure or player mismatch for bet ${bet.id}.`,
      `बेट ${bet.id} का P&L स्नैपशॉट अमान्य है।`,
      "PL_SNAPSHOT_INVALID"
    );
  }

  const recomputedHash = hashRequestPayload({
    version: "PHASE_4_4_OPTION_A",
    playerId: snapshotRow.playerId,
    rootCeilingPct: rootCeilingStr,
    chain,
    policyVersionIds,
  });

  if (recomputedHash !== snapshotRow.snapshotHash) {
    throw new FinanceValidationError(
      `Snapshot cryptographic hash mismatch for bet ${bet.id}. Possible tampering detected.`,
      `बेट ${bet.id} के स्नैपशॉट का हैश मेल नहीं खाया।`,
      "PL_SNAPSHOT_TAMPERED"
    );
  }

  const inline = bet.entitlementSnapshot as Partial<CanonicalPlacementSnapshot>;
  if (inline.snapshotHash !== snapshotRow.snapshotHash) {
    throw new FinanceValidationError(
      `Bet inline snapshot mismatch with immutable snapshot ledger for bet ${bet.id}.`,
      `बेट स्नैपशॉट मिलान विफल रहा।`,
      "PL_SNAPSHOT_INVALID"
    );
  }

  // Validate monotonic chain percentages
  let totalRetained = ZERO_DECIMAL;
  for (let i = 0; i < chain.length; i++) {
    const curr = chain[i]!;
    const granted = toMoneyDecimal(curr.grantedPlSharePct);
    const retained = toMoneyDecimal(curr.retainedDifferentialPct);
    const nextGranted = i < chain.length - 1 ? toMoneyDecimal(chain[i + 1]!.grantedPlSharePct) : ZERO_DECIMAL;
    if (!granted.minus(nextGranted).eq(retained) || retained.lt(0)) {
      throw new FinanceValidationError(
        `Corrupt differential arithmetic inside snapshot for bet ${bet.id}.`,
        `बेट स्नैपशॉट में प्रतिशत गणना त्रुटि है।`,
        "PL_SNAPSHOT_INVALID"
      );
    }
    totalRetained = totalRetained.plus(retained);
  }

  if (!totalRetained.eq(HUNDRED_PCT)) {
    throw new FinanceValidationError(
      `Snapshot retained percentages sum to ${totalRetained.toFixed(4)}%, expected 100.0000%.`,
      "स्नैपशॉट के कुल हिस्से 100% नहीं हैं।",
      "PL_SNAPSHOT_INVALID"
    );
  }

  return {
    version: "PHASE_4_4_OPTION_A",
    playerId: snapshotRow.playerId,
    rootCeilingPct: rootCeilingStr,
    chain,
    policyVersionIds,
    snapshotHash: snapshotRow.snapshotHash,
  };
}

export async function createMarketForAdmin(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: {
    sportOrCategory: string;
    eventName: string;
    marketType: MarketType;
  }
) {
  if (actor.role !== "MASTER_ADMIN") {
    throw new FinanceForbiddenError(
      "Only Master Admin can create betting markets.",
      "केवल Master Admin ही बेटिंग मार्केट बना सकते हैं।",
      "MARKET_CREATE_FORBIDDEN"
    );
  }

  const sportOrCategory = input.sportOrCategory.trim();
  const eventName = input.eventName.trim();
  if (!sportOrCategory || !eventName) {
    throw new FinanceValidationError(
      "sportOrCategory and eventName are required.",
      "स्पोर्ट/श्रेणी और इवेंट नाम आवश्यक हैं।"
    );
  }

  const market = await prisma.$transaction(async (tx) => {
    const created = await tx.market.create({
      data: {
        sportOrCategory: sportOrCategory.slice(0, 64),
        eventName: eventName.slice(0, 200),
        marketType: input.marketType,
        status: "OPEN",
      },
    });

    await recordAuditLog(tx, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "MARKET_CREATED",
      targetType: "MARKET",
      targetId: created.id,
      afterState: {
        sportOrCategory: created.sportOrCategory,
        eventName: created.eventName,
        marketType: created.marketType,
        status: created.status,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    return created;
  });

  return {
    market: {
      ...market,
      createdAt: market.createdAt.toISOString(),
      settledAt: market.settledAt ? market.settledAt.toISOString() : null,
    },
  };
}

export async function placePlayerBetWithSnapshot(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: {
    marketId: string;
    selection: string;
    side: BetSide;
    oddsOrRun: unknown;
    stake: unknown;
    idempotencyKey: string;
    endpoint?: string;
  }
) {
  if (actor.role !== "PLAYER") {
    throw new FinanceForbiddenError(
      "Only PLAYER accounts can place bets.",
      "केवल PLAYER अकाउंट ही बेट लगा सकते हैं।",
      "PLAYER_ONLY_BET_FORBIDDEN"
    );
  }

  const marketId = input.marketId.trim();
  const selection = input.selection.trim();
  const idempotencyKey = input.idempotencyKey.trim();
  const endpoint = input.endpoint ?? "POST:/api/v1/bets";

  if (!UUID_REGEX.test(marketId)) {
    throw new FinanceValidationError("Valid marketId UUID is required.", "मान्य मार्केट आईडी आवश्यक है।");
  }
  if (!selection || selection.length > 160) {
    throw new FinanceValidationError("Selection is required (1-160 chars).", "चयन नाम (1-160 अक्षर) आवश्यक है।");
  }
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new FinanceValidationError("Idempotency-Key header is required.", "Idempotency-Key हेडर आवश्यक है।");
  }

  const stake = parsePositiveMoney(input.stake);
  const oddsOrRun = parsePositiveMoney(input.oddsOrRun);
  const requestHash = hashRequestPayload({
    marketId,
    selection,
    side: input.side,
    oddsOrRun: oddsOrRun.toFixed(4),
    stake: stake.toFixed(4),
  });

  const existingIdempotency = await prisma.idempotencyRecord.findUnique({
    where: {
      actorUserId_endpoint_idempotencyKey: {
        actorUserId: actor.userId,
        endpoint,
        idempotencyKey,
      },
    },
  });

  if (existingIdempotency && existingIdempotency.expiresAt > new Date()) {
    if (existingIdempotency.requestHash !== requestHash) {
      throw new FinanceConflictError(
        "Idempotency-Key already used with different bet payload.",
        "यह Idempotency-Key अलग बेट विवरण के साथ उपयोग हो चुकी है।",
        "IDEMPOTENCY_CONFLICT"
      );
    }
    return {
      statusCode: existingIdempotency.responseStatus,
      body: existingIdempotency.responseBody as Record<string, unknown>,
      replayed: true,
    };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const market = await tx.market.findUnique({
        where: { id: marketId },
      });
      if (!market) {
        throw new FinanceNotFoundError("Market not found.", "मार्केट नहीं मिला।", "MARKET_NOT_FOUND");
      }
      if (market.status !== "OPEN") {
        throw new FinanceValidationError(
          `Market status is ${market.status}; bets can only be placed on OPEN markets.`,
          `मार्केट अभी ${market.status} है; केवल OPEN मार्केट में बेट लगाई जा सकती है।`,
          "MARKET_NOT_OPEN"
        );
      }

      const player = await tx.user.findUnique({
        where: { id: actor.userId },
        select: { id: true, username: true, role: true, status: true, isArchived: true },
      });

      if (!player || player.isArchived || player.role !== "PLAYER") {
        throw new FinanceForbiddenError("Active PLAYER account required.", "सक्रिय PLAYER अकाउंट आवश्यक है।");
      }
      if (player.status !== "ACTIVE") {
        throw new AccountStatusError(
          `Account status ${player.status} cannot place bets.`,
          `अकाउंट स्थिति (${player.status}) के कारण बेट लगाना संभव नहीं है।`
        );
      }

      let liability: Decimal;
      let potentialProfit: Decimal;

      if (market.marketType === "SESSION") {
        liability = stake;
        potentialProfit = stake;
      } else {
        if (oddsOrRun.lte(ONE_DECIMAL)) {
          throw new FinanceValidationError(
            "Match/Casino decimal odds must be greater than 1.00.",
            "Match/Casino ऑड्स 1.00 से अधिक होने चाहिए।"
          );
        }
        const netOddsFactor = oddsOrRun.minus(ONE_DECIMAL);
        if (input.side === "LAY") {
          liability = stake.mul(netOddsFactor).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
          potentialProfit = stake;
        } else {
          liability = stake;
          potentialProfit = stake.mul(netOddsFactor).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
        }
      }

      const lockedAccounts = await lockAccountsForUsers(tx, [player.id]);
      const acc = lockedAccounts.get(player.id)!;
      const walletBefore = toMoneyDecimal(acc.walletBalance);
      const exposureBefore = toMoneyDecimal(acc.exposureLocked);

      if (walletBefore.lt(liability)) {
        throw new InsufficientBalanceError(
          `Insufficient Coins in Player Wallet: available ${walletBefore.toFixed(2)}, required liability ${liability.toFixed(2)}.`,
          `पर्याप्त कॉइन्स नहीं हैं: उपलब्ध ${walletBefore.toFixed(2)}, आवश्यक ${liability.toFixed(2)}।`
        );
      }

      const snapshot = await captureBetPlacementSnapshot(tx, player.id);

      const walletAfter = walletBefore.minus(liability);
      const exposureAfter = exposureBefore.plus(liability);

      await tx.account.update({
        where: { userId: player.id },
        data: {
          walletBalance: walletAfter.toFixed(4),
          exposureLocked: exposureAfter.toFixed(4),
          version: { increment: 1 },
        },
      });

      const betId = randomUUID();
      const betRef = generateTransactionRef("BET");

      const createdBet = await tx.bet.create({
        data: {
          id: betId,
          betRef,
          idempotencyKey: `bet:${idempotencyKey}:${player.id}`,
          playerId: player.id,
          marketId: market.id,
          betType: market.marketType as unknown as BetType,
          selection,
          side: input.side,
          oddsOrRun: oddsOrRun.toFixed(4),
          stake: stake.toFixed(4),
          liability: liability.toFixed(4),
          potentialProfit: potentialProfit.toFixed(4),
          status: "OPEN",
          entitlementSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.betPlSnapshot.create({
        data: {
          betId: createdBet.id,
          playerId: player.id,
          rootCeilingPct: snapshot.rootCeilingPct,
          chain: snapshot.chain as unknown as Prisma.InputJsonValue,
          policyVersionIds: snapshot.policyVersionIds as unknown as Prisma.InputJsonValue,
          snapshotHash: snapshot.snapshotHash,
        },
      });

      const commSnapshot = await captureBetCommissionSnapshot(
        tx,
        player.id,
        createdBet.betType,
        market.sportOrCategory
      );
      if (commSnapshot) {
        await tx.betCommissionSnapshot.create({
          data: {
            betId: createdBet.id,
            playerId: player.id,
            commissionType: commSnapshot.commissionType,
            rootCeilingPct: commSnapshot.rootCeilingPct,
            chain: commSnapshot.chain as unknown as Prisma.InputJsonValue,
            policyVersionIds: commSnapshot.policyVersionIds as unknown as Prisma.InputJsonValue,
            snapshotHash: commSnapshot.snapshotHash,
          },
        });
      }

      const lockTxRef = generateTransactionRef("BET");
      await postBalancedLedgerTransaction(tx, {
        transactionRef: lockTxRef,
        category: "BET_LOCK",
        referenceType: "BET_LOCK",
        referenceId: createdBet.id,
        description: `Bet ${betRef} exposure lock (${liability.toFixed(2)} Coins on ${selection})`,
        idempotencyKey: `betlock:${idempotencyKey}:${player.id}`,
        createdBy: player.id,
        lines: [
          {
            accountScope: "USER",
            accountUserId: player.id,
            counterpartyUserId: null,
            direction: "DEBIT",
            bucket: "WALLET",
            amount: liability,
            bucketBalanceAfter: walletAfter,
          },
          {
            accountScope: "USER",
            accountUserId: player.id,
            counterpartyUserId: null,
            direction: "CREDIT",
            bucket: "EXPOSURE",
            amount: liability,
            bucketBalanceAfter: exposureAfter,
          },
        ],
      });

      await recordAuditLog(tx, {
        actorUserId: player.id,
        actorRole: player.role,
        action: "BET_PLACED_WITH_SNAPSHOT",
        targetType: "BET",
        targetId: createdBet.id,
        afterState: {
          betRef,
          marketId: market.id,
          selection,
          side: input.side,
          stake: stake.toFixed(4),
          liability: liability.toFixed(4),
          potentialProfit: potentialProfit.toFixed(4),
          snapshotHash: snapshot.snapshotHash,
          snapshotChain: snapshot.chain,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      const body = {
        bet: {
          id: createdBet.id,
          betRef: createdBet.betRef,
          marketId: createdBet.marketId,
          betType: createdBet.betType,
          selection: createdBet.selection,
          side: createdBet.side,
          oddsOrRun: formatMoney(createdBet.oddsOrRun, 4),
          stake: formatMoney(createdBet.stake, 4),
          liability: formatMoney(createdBet.liability, 4),
          potentialProfit: formatMoney(createdBet.potentialProfit, 4),
          status: createdBet.status,
          placedAt: createdBet.placedAt.toISOString(),
          snapshot,
        },
      };

      await tx.idempotencyRecord.upsert({
        where: {
          actorUserId_endpoint_idempotencyKey: {
            actorUserId: actor.userId,
            endpoint,
            idempotencyKey,
          },
        },
        create: {
          actorUserId: actor.userId,
          endpoint,
          idempotencyKey,
          requestHash,
          responseStatus: 201,
          responseBody: body as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        update: {
          requestHash,
          responseStatus: 201,
          responseBody: body as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      return { statusCode: 201, body, replayed: false };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new FinanceConflictError(
        "Duplicate bet placement blocked cleanly.",
        "डुप्लिकेट बेट को ब्लॉक कर दिया गया है।",
        "DUPLICATE_BET"
      );
    }
    throw err;
  }
}

export interface BetOutcomeOverride {
  outcome: "WON" | "LOST" | "VOID" | "CANCELLED";
  playerNetPl?: string | number;
}

export async function settleMarketAndPostPl(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: {
    marketId: string;
    settlementKey: string;
    declaredResult: string;
    winningSelection?: string | null;
    isVoidMarket?: boolean;
    betOverrides?: Record<string, BetOutcomeOverride>;
    idempotencyKey: string;
    endpoint?: string;
  }
) {
  if (actor.role !== "MASTER_ADMIN") {
    throw new FinanceForbiddenError(
      "Only Master Admin or authorized settlement engine can settle markets & post P&L.",
      "केवल Master Admin ही मार्केट सेटलमेंट और P&L पोस्ट कर सकते हैं।",
      "SETTLEMENT_FORBIDDEN"
    );
  }

  const marketId = input.marketId.trim();
  const settlementKey = input.settlementKey.trim();
  const declaredResult = input.declaredResult.trim();
  const idempotencyKey = input.idempotencyKey.trim();
  const endpoint = input.endpoint ?? `POST:/api/v1/markets/${marketId}/settle`;

  if (!UUID_REGEX.test(marketId)) {
    throw new FinanceValidationError("Valid marketId UUID is required.", "मान्य मार्केट आईडी आवश्यक है।");
  }
  if (!settlementKey || settlementKey.length > 128) {
    throw new FinanceValidationError("settlementKey is required (1-128 chars).", "settlementKey आवश्यक है।");
  }
  if (!declaredResult || declaredResult.length > 160) {
    throw new FinanceValidationError("declaredResult is required (1-160 chars).", "घोषित परिणाम आवश्यक है।");
  }
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new FinanceValidationError("Idempotency-Key header is required.", "Idempotency-Key हेडर आवश्यक है।");
  }

  const requestHash = hashRequestPayload({
    marketId,
    settlementKey,
    declaredResult,
    winningSelection: input.winningSelection ?? null,
    isVoidMarket: Boolean(input.isVoidMarket),
    betOverrides: input.betOverrides ?? null,
  });

  const existingIdempotency = await prisma.idempotencyRecord.findUnique({
    where: {
      actorUserId_endpoint_idempotencyKey: {
        actorUserId: actor.userId,
        endpoint,
        idempotencyKey,
      },
    },
  });

  if (existingIdempotency && existingIdempotency.expiresAt > new Date()) {
    if (existingIdempotency.requestHash !== requestHash) {
      throw new FinanceConflictError(
        "Idempotency-Key already used with different settlement payload.",
        "यह Idempotency-Key अलग सेटलमेंट विवरण के साथ उपयोग हो चुकी है।",
        "IDEMPOTENCY_CONFLICT"
      );
    }
    return {
      statusCode: existingIdempotency.responseStatus,
      body: existingIdempotency.responseBody as Record<string, unknown>,
      replayed: true,
    };
  }

  // Check if settlementKey was already processed idempotently outside Idempotency-Key
  const existingMarketSettlement = await prisma.marketSettlement.findUnique({
    where: { settlementKey },
  });
  if (existingMarketSettlement) {
    throw new FinanceConflictError(
      `Settlement key "${settlementKey}" has already been applied.`,
      `सेटलमेंट कुंजी "${settlementKey}" पहले ही लागू हो चुकी है।`,
      "DUPLICATE_SETTLEMENT"
    );
  }

  let snapshotAuditToPersist: {
    betId: string;
    reason: string;
    code: string;
  } | null = null;

  try {
    return await prisma.$transaction(async (tx) => {
      const lockedMarkets = await tx.$queryRaw<Array<{ id: string; status: MarketStatus }>>(Prisma.sql`
        SELECT id, status FROM markets WHERE id = ${marketId}::uuid FOR UPDATE
      `);

      if (lockedMarkets.length === 0) {
        throw new FinanceNotFoundError("Market not found.", "मार्केट नहीं मिला।", "MARKET_NOT_FOUND");
      }
      const marketRow = lockedMarkets[0]!;
      if (marketRow.status === "SETTLED" || marketRow.status === "VOID") {
        throw new FinanceConflictError(
          `Market is already ${marketRow.status} and cannot be settled twice.`,
          `मार्केट पहले ही ${marketRow.status} हो चुका है।`,
          "MARKET_ALREADY_SETTLED"
        );
      }

      const openBets = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM bets WHERE market_id = ${marketId}::uuid AND status = 'OPEN' ORDER BY id ASC FOR UPDATE
      `);
      const betIds = openBets.map((b) => b.id);

      const bets = betIds.length
        ? await tx.bet.findMany({
            where: { id: { in: betIds } },
            orderBy: { id: "asc" },
            include: {
              plSnapshot: true,
              commissionSnapshot: true,
              plSettlement: { select: { id: true } },
            },
          })
        : [];

      const marketSettlement = await tx.marketSettlement.create({
        data: {
          marketId,
          settlementKey,
          declaredResult,
          settledBy: actor.userId,
        },
      });

      const userIdsToLock = new Set<string>();
      for (const b of bets) {
        userIdsToLock.add(b.playerId);
        if (b.plSnapshot) {
          const chain = b.plSnapshot.chain as unknown as SnapshotChainNode[];
          if (Array.isArray(chain)) {
            for (const node of chain) userIdsToLock.add(node.userId);
          }
        }
        if (b.commissionSnapshot) {
          const commChain = b.commissionSnapshot.chain as unknown as CommissionSnapshotNode[];
          if (Array.isArray(commChain)) {
            for (const node of commChain) userIdsToLock.add(node.userId);
          }
        }
      }
      const lockedAccounts = await lockAccountsForUsers(tx, Array.from(userIdsToLock));

      // Preload running PL_SHARE and Commission balances per user inside tx after locking accounts
      const plRunningMap = new Map<string, Decimal>();
      const commRunningMap = new Map<string, Decimal>();
      if (userIdsToLock.size > 0) {
        const userUuidList = Array.from(userIdsToLock);
        const plRows = await tx.$queryRaw<
          Array<{ account_user_id: string; net_pl: Prisma.Decimal }>
        >(Prisma.sql`
          SELECT
            account_user_id,
            COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_pl
          FROM ledger_entries
          WHERE account_scope = 'USER'
            AND bucket = 'PL_SHARE'
            AND account_user_id IN (${Prisma.join(userUuidList.map((id) => Prisma.sql`${id}::uuid`))})
          GROUP BY account_user_id
        `);
        for (const row of plRows) {
          plRunningMap.set(row.account_user_id, toMoneyDecimal(row.net_pl));
        }

        const commRows = await tx.$queryRaw<
          Array<{ account_user_id: string; bucket: string; net_comm: Prisma.Decimal }>
        >(Prisma.sql`
          SELECT
            account_user_id,
            bucket::text AS bucket,
            COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_comm
          FROM ledger_entries
          WHERE account_scope = 'USER'
            AND bucket IN ('MATCH_COMM', 'SESSION_COMM', 'CASINO_COMM')
            AND account_user_id IN (${Prisma.join(userUuidList.map((id) => Prisma.sql`${id}::uuid`))})
          GROUP BY account_user_id, bucket
        `);
        for (const row of commRows) {
          commRunningMap.set(`${row.account_user_id}:${row.bucket}`, toMoneyDecimal(row.net_comm));
        }
      }

      const workingWallet = new Map<string, { wallet: Decimal; exposure: Decimal }>();
      for (const [uid, acc] of lockedAccounts.entries()) {
        workingWallet.set(uid, {
          wallet: toMoneyDecimal(acc.walletBalance),
          exposure: toMoneyDecimal(acc.exposureLocked),
        });
      }

      const settlementResults: Array<{
        betId: string;
        betRef: string;
        playerId: string;
        betStatus: BetStatus;
        playerNetPl: string;
        uplinePoolAmount: string;
        totalDistributed: string;
        plSettlementRef: string;
        plSettlementStatus: PLSettlementStatus;
        distributions: Array<{
          beneficiaryUserId: string;
          username: string;
          role: UserRole;
          cumulativePct: string;
          retainedDifferentialPct: string;
          amount: string;
        }>;
      }> = [];

      const now = new Date();

      for (const bet of bets) {
        if (bet.plSettlement) {
          throw new FinanceConflictError(
            `Bet ${bet.betRef} already has a P&L settlement posted.`,
            `बेट ${bet.betRef} का P&L पहले ही पोस्ट हो चुका है।`,
            "DUPLICATE_BET_SETTLEMENT"
          );
        }

        // Strict OPTION A validation: NEVER fall back to current user_entitlements
        let verifiedSnapshot: CanonicalPlacementSnapshot;
        try {
          verifiedSnapshot = verifyStoredSnapshotIntegrity(bet, bet.plSnapshot);
        } catch (err) {
          const fe = err as FinanceError;
          snapshotAuditToPersist = {
            betId: bet.id,
            reason: fe.message,
            code: fe.code ?? "PL_SNAPSHOT_INVALID",
          };
          throw err;
        }

        const override = input.betOverrides?.[bet.id];
        const liability = toMoneyDecimal(bet.liability);
        const potentialProfit = toMoneyDecimal(bet.potentialProfit);

        let targetStatus: BetStatus;
        let playerNetPl: Decimal;

        if (input.isVoidMarket || override?.outcome === "VOID" || override?.outcome === "CANCELLED") {
          targetStatus = override?.outcome === "CANCELLED" ? "CANCELLED" : "VOID";
          playerNetPl = ZERO_DECIMAL;
        } else if (override) {
          targetStatus = override.outcome === "WON" ? "WON" : "LOST";
          if (override.playerNetPl !== undefined) {
            playerNetPl = toMoneyDecimal(override.playerNetPl);
            if (targetStatus === "WON" && playerNetPl.lte(0)) {
              throw new FinanceValidationError("WON bet override requires positive playerNetPl.", "WON बेट के लिए पॉजिटिव P&L आवश्यक है।");
            }
            if (targetStatus === "LOST" && playerNetPl.gte(0)) {
              throw new FinanceValidationError("LOST bet override requires negative playerNetPl.", "LOST बेट के लिए नेगेटिव P&L आवश्यक है।");
            }
          } else {
            playerNetPl = targetStatus === "WON" ? potentialProfit : liability.negated();
          }
        } else if (input.winningSelection) {
          const matchesSelection = bet.selection.toLowerCase() === input.winningSelection.trim().toLowerCase();
          const playerWon =
            bet.side === "BACK" || bet.side === "YES" ? matchesSelection : !matchesSelection;
          targetStatus = playerWon ? "WON" : "LOST";
          playerNetPl = playerWon ? potentialProfit : liability.negated();
        } else {
          throw new FinanceValidationError(
            "Market settlement requires winningSelection, isVoidMarket=true, or explicit betOverrides.",
            "सेटलमेंट के लिए winningSelection, isVoidMarket, या betOverrides आवश्यक है।"
          );
        }

        // 1. Settle Player WALLET & EXPOSURE via double-entry BET_SETTLEMENT
        const playerBal = workingWallet.get(bet.playerId)!;
        if (playerBal.exposure.lt(liability)) {
          throw new FinanceValidationError(
            `Exposure underflow settling bet ${bet.betRef}.`,
            `बेट ${bet.betRef} का एक्सपोज़र कम है।`
          );
        }
        const exposureAfter = playerBal.exposure.minus(liability);
        let walletAfter = playerBal.wallet;
        const betSettlementLines: LedgerPostingLineInput[] = [
          {
            accountScope: "USER",
            accountUserId: bet.playerId,
            counterpartyUserId: null,
            direction: "DEBIT",
            bucket: "EXPOSURE",
            amount: liability,
            bucketBalanceAfter: exposureAfter,
          },
        ];

        if (playerNetPl.eq(0)) {
          // VOID / zero net: return full locked liability back to player wallet
          walletAfter = playerBal.wallet.plus(liability);
          betSettlementLines.push({
            accountScope: "USER",
            accountUserId: bet.playerId,
            counterpartyUserId: null,
            direction: "CREDIT",
            bucket: "WALLET",
            amount: liability,
            bucketBalanceAfter: walletAfter,
          });
        } else if (playerNetPl.gt(0)) {
          // Player WON: unlock liability + credit winnings (profit funded from SYSTEM_TREASURY)
          const totalReturn = liability.plus(playerNetPl);
          walletAfter = playerBal.wallet.plus(totalReturn);
          betSettlementLines.push(
            {
              accountScope: "SYSTEM_TREASURY",
              accountUserId: null,
              counterpartyUserId: bet.playerId,
              direction: "DEBIT",
              bucket: "WALLET",
              amount: playerNetPl,
              bucketBalanceAfter: ZERO_DECIMAL,
            },
            {
              accountScope: "USER",
              accountUserId: bet.playerId,
              counterpartyUserId: null,
              direction: "CREDIT",
              bucket: "WALLET",
              amount: totalReturn,
              bucketBalanceAfter: walletAfter,
            }
          );
        } else {
          // Player LOST: locked exposure is forfeited to SYSTEM_TREASURY
          const lossAbs = playerNetPl.abs();
          if (lossAbs.gt(liability)) {
            // If override loss exceeds locked liability, deduct additional from wallet safely
            const extraLoss = lossAbs.minus(liability);
            if (playerBal.wallet.lt(extraLoss)) {
              throw new InsufficientBalanceError(
                `Insufficient wallet balance for settled loss on bet ${bet.betRef}.`,
                `सेटल हानि के लिए वॉलेट में पर्याप्त बैलेंस नहीं है।`
              );
            }
            walletAfter = playerBal.wallet.minus(extraLoss);
            betSettlementLines.push({
              accountScope: "USER",
              accountUserId: bet.playerId,
              counterpartyUserId: null,
              direction: "DEBIT",
              bucket: "WALLET",
              amount: extraLoss,
              bucketBalanceAfter: walletAfter,
            });
          } else if (lossAbs.lt(liability)) {
            const refund = liability.minus(lossAbs);
            walletAfter = playerBal.wallet.plus(refund);
            betSettlementLines.push({
              accountScope: "USER",
              accountUserId: bet.playerId,
              counterpartyUserId: null,
              direction: "CREDIT",
              bucket: "WALLET",
              amount: refund,
              bucketBalanceAfter: walletAfter,
            });
          }
          betSettlementLines.push({
            accountScope: "SYSTEM_TREASURY",
            accountUserId: null,
            counterpartyUserId: bet.playerId,
            direction: "CREDIT",
            bucket: "WALLET",
            amount: lossAbs,
            bucketBalanceAfter: ZERO_DECIMAL,
          });
        }

        playerBal.wallet = walletAfter;
        playerBal.exposure = exposureAfter;

        await tx.account.update({
          where: { userId: bet.playerId },
          data: {
            walletBalance: walletAfter.toFixed(4),
            exposureLocked: exposureAfter.toFixed(4),
            version: { increment: 1 },
          },
        });

        await postBalancedLedgerTransaction(tx, {
          transactionRef: generateTransactionRef("BET"),
          category: "BET_SETTLEMENT",
          referenceType: "BET_SETTLEMENT",
          referenceId: bet.id,
          description: `Bet ${bet.betRef} settled ${targetStatus} (Player Net P&L: ${playerNetPl.toFixed(2)} Coins)`,
          idempotencyKey: `betsettle:${settlementKey}:${bet.id}`,
          createdBy: actor.userId,
          lines: betSettlementLines,
        });

        await tx.bet.update({
          where: { id: bet.id },
          data: {
            status: targetStatus,
            playerNetPl: playerNetPl.toFixed(4),
            settledAt: now,
          },
        });

        // 2. Differential P&L Distribution & Separate PL_SHARE Double-Entry Ledger
        const plCalc = calculateDifferentialPlDistribution(verifiedSnapshot.chain, playerNetPl);
        const settlementRef = generateTransactionRef("PLS");

        if (playerNetPl.eq(0)) {
          await tx.pLSettlement.create({
            data: {
              settlementRef,
              betId: bet.id,
              marketSettlementId: marketSettlement.id,
              financialTransactionId: null,
              playerNetPl: "0.0000",
              uplinePoolAmount: "0.0000",
              totalDistributed: "0.0000",
              status: "ZERO_NOOP",
              settledBy: actor.userId,
              settledAt: now,
            },
          });

          settlementResults.push({
            betId: bet.id,
            betRef: bet.betRef,
            playerId: bet.playerId,
            betStatus: targetStatus,
            playerNetPl: "0.0000",
            uplinePoolAmount: "0.0000",
            totalDistributed: "0.0000",
            plSettlementRef: settlementRef,
            plSettlementStatus: "ZERO_NOOP",
            distributions: [],
          });

          await processBetCommissionInTx(tx, {
            actorUserId: actor.userId,
            actorRole: actor.role,
            marketSettlementId: marketSettlement.id,
            settlementKey,
            bet: {
              id: bet.id,
              betRef: bet.betRef,
              betType: bet.betType,
              status: targetStatus,
              stake: bet.stake,
              playerNetPl: new Prisma.Decimal("0.0000"),
              commissionSnapshot: bet.commissionSnapshot,
            },
            commRunningMap,
          });
          continue;
        }

        const plLines: LedgerPostingLineInput[] = [];
        const uplineProfit = plCalc.uplinePoolAmount.gt(0);
        const poolAbs = plCalc.uplinePoolAmount.abs();

        // Balancing SYSTEM_TREASURY line for PL_SHARE conservation
        plLines.push({
          accountScope: "SYSTEM_TREASURY",
          accountUserId: null,
          counterpartyUserId: bet.playerId,
          direction: uplineProfit ? "DEBIT" : "CREDIT",
          bucket: "PL_SHARE",
          amount: poolAbs,
          bucketBalanceAfter: ZERO_DECIMAL,
        });

        for (const item of plCalc.items) {
          const amtAbs = item.amount.abs();
          if (amtAbs.eq(0)) continue;

          const currentPl = plRunningMap.get(item.userId) ?? ZERO_DECIMAL;
          const nextPl = currentPl.plus(item.amount);
          plRunningMap.set(item.userId, nextPl);

          plLines.push({
            accountScope: "USER",
            accountUserId: item.userId,
            counterpartyUserId: bet.playerId,
            direction: item.amount.gt(0) ? "CREDIT" : "DEBIT",
            bucket: "PL_SHARE",
            amount: amtAbs,
            bucketBalanceAfter: nextPl,
          });
        }

        const { transaction: plTx } = await postBalancedLedgerTransaction(tx, {
          transactionRef: settlementRef,
          category: "PL_SHARE",
          referenceType: "PL_SETTLEMENT",
          referenceId: bet.id,
          description: `P&L Settlement ${settlementRef} for Bet ${bet.betRef} (Player Net P&L: ${playerNetPl.toFixed(2)} Coins)`,
          idempotencyKey: `plsettle:${settlementKey}:${bet.id}`,
          createdBy: actor.userId,
          lines: plLines,
        });

        const plSettlement = await tx.pLSettlement.create({
          data: {
            settlementRef,
            betId: bet.id,
            marketSettlementId: marketSettlement.id,
            financialTransactionId: plTx.id,
            playerNetPl: playerNetPl.toFixed(4),
            uplinePoolAmount: plCalc.uplinePoolAmount.toFixed(4),
            totalDistributed: plCalc.totalDistributed.toFixed(4),
            status: "POSTED",
            settledBy: actor.userId,
            settledAt: now,
          },
        });

        for (const item of plCalc.items) {
          await tx.pLShareDistribution.create({
            data: {
              betId: bet.id,
              plSettlementId: plSettlement.id,
              beneficiaryUserId: item.userId,
              role: item.role,
              cumulativePct: item.cumulativePct.toFixed(4),
              retainedDifferentialPct: item.retainedDifferentialPct.toFixed(4),
              amount: item.amount.toFixed(4),
            },
          });
        }

        // Pairwise cumulative upline obligation (parentUserId -> childUserId).plNet
        // Cumulative sum above child_i equals exact pass-through owed from child_i up to parent_i
        let cumulativePassUp = ZERO_DECIMAL;
        for (let i = 0; i < plCalc.items.length - 1; i++) {
          const upper = plCalc.items[i]!;
          const lower = plCalc.items[i + 1]!;
          cumulativePassUp = cumulativePassUp.plus(upper.amount);

          await tx.parentChildBalance.upsert({
            where: {
              parentUserId_childUserId: {
                parentUserId: upper.userId,
                childUserId: lower.userId,
              },
            },
            create: {
              parentUserId: upper.userId,
              childUserId: lower.userId,
              plNet: cumulativePassUp.toFixed(4),
            },
            update: {
              plNet: { increment: cumulativePassUp.toFixed(4) },
            },
          });
        }

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: "PL_SETTLEMENT_POSTED",
          targetType: "PL_SETTLEMENT",
          targetId: plSettlement.id,
          afterState: {
            settlementRef,
            betId: bet.id,
            betRef: bet.betRef,
            marketId,
            marketSettlementId: marketSettlement.id,
            financialTransactionId: plTx.id,
            playerId: bet.playerId,
            playerNetPl: playerNetPl.toFixed(4),
            uplinePoolAmount: plCalc.uplinePoolAmount.toFixed(4),
            totalDistributed: plCalc.totalDistributed.toFixed(4),
            snapshotHash: verifiedSnapshot.snapshotHash,
            distributions: plCalc.items.map((d) => ({
              userId: d.userId,
              username: d.username,
              role: d.role,
              cumulativePct: d.cumulativePct.toFixed(4),
              retainedDifferentialPct: d.retainedDifferentialPct.toFixed(4),
              amount: d.amount.toFixed(4),
            })),
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });

        settlementResults.push({
          betId: bet.id,
          betRef: bet.betRef,
          playerId: bet.playerId,
          betStatus: targetStatus,
          playerNetPl: playerNetPl.toFixed(4),
          uplinePoolAmount: plCalc.uplinePoolAmount.toFixed(4),
          totalDistributed: plCalc.totalDistributed.toFixed(4),
          plSettlementRef: settlementRef,
          plSettlementStatus: "POSTED",
          distributions: plCalc.items.map((d) => ({
            beneficiaryUserId: d.userId,
            username: d.username,
            role: d.role,
            cumulativePct: formatMoney(d.cumulativePct, 2),
            retainedDifferentialPct: formatMoney(d.retainedDifferentialPct, 2),
            amount: formatMoney(d.amount, 4),
          })),
        });

        await processBetCommissionInTx(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          marketSettlementId: marketSettlement.id,
          settlementKey,
          bet: {
            id: bet.id,
            betRef: bet.betRef,
            betType: bet.betType,
            status: targetStatus,
            stake: bet.stake,
            playerNetPl: new Prisma.Decimal(playerNetPl.toFixed(4)),
            commissionSnapshot: bet.commissionSnapshot,
          },
          commRunningMap,
        });
      }

      const finalMarketStatus: MarketStatus = input.isVoidMarket ? "VOID" : "SETTLED";
      await tx.market.update({
        where: { id: marketId },
        data: {
          status: finalMarketStatus,
          settledAt: now,
        },
      });

      const body = {
        marketSettlement: {
          id: marketSettlement.id,
          marketId,
          settlementKey,
          declaredResult,
          marketStatus: finalMarketStatus,
          settledAt: marketSettlement.settledAt.toISOString(),
        },
        settledBetsCount: settlementResults.length,
        settlements: settlementResults,
        policyMetadata: PL_POLICY_METADATA,
      };

      await tx.idempotencyRecord.upsert({
        where: {
          actorUserId_endpoint_idempotencyKey: {
            actorUserId: actor.userId,
            endpoint,
            idempotencyKey,
          },
        },
        create: {
          actorUserId: actor.userId,
          endpoint,
          idempotencyKey,
          requestHash,
          responseStatus: 200,
          responseBody: body as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        update: {
          requestHash,
          responseStatus: 200,
          responseBody: body as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      return { statusCode: 200, body, replayed: false };
    });
  } catch (err) {
    const auditSnapshotFail = snapshotAuditToPersist as {
      betId: string;
      reason: string;
      code: string;
    } | null;
    if (auditSnapshotFail) {
      await recordAuditLog(prisma, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "PL_SETTLEMENT_SNAPSHOT_INVALID",
        targetType: "BET",
        targetId: auditSnapshotFail.betId,
        afterState: {
          marketId,
          settlementKey,
          errorCode: auditSnapshotFail.code,
          reason: auditSnapshotFail.reason,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      }).catch(() => {});
    }

    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new FinanceConflictError(
        "Duplicate settlement blocked cleanly by database uniqueness constraint.",
        "डुप्लिकेट सेटलमेंट डेटाबेस द्वारा ब्लॉक कर दिया गया है।",
        "DUPLICATE_SETTLEMENT"
      );
    }
    throw err;
  }
}

export async function listMarketsForActor() {
  const markets = await prisma.market.findMany({
    orderBy: [{ createdAt: "desc" }],
    take: 50,
    include: {
      _count: { select: { bets: true } },
    },
  });

  return {
    markets: markets.map((m) => ({
      id: m.id,
      sportOrCategory: m.sportOrCategory,
      eventName: m.eventName,
      marketType: m.marketType,
      status: m.status,
      betsCount: m._count.bets,
      createdAt: m.createdAt.toISOString(),
      settledAt: m.settledAt ? m.settledAt.toISOString() : null,
    })),
  };
}

export interface ListBetsQuery {
  playerId?: string;
  marketType?: MarketType;
  status?: BetStatus;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export async function listBetsForActor(actor: AuthenticatedActor, query: ListBetsQuery = {}) {
  const page = Math.max(1, Number(query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 50)));
  const skip = (page - 1) * limit;

  let where: Prisma.BetWhereInput = {};
  if (actor.role === "PLAYER") {
    if (query.playerId && query.playerId !== actor.userId) {
      throw new FinanceForbiddenError(
        "Players can only view their own bets.",
        "खिलाड़ी केवल अपनी बेट देख सकते हैं।",
        "BRANCH_FORBIDDEN"
      );
    }
    where = { playerId: actor.userId };
  } else if (query.playerId) {
    if (!UUID_REGEX.test(query.playerId)) {
      throw new FinanceValidationError("Invalid playerId UUID.", "अमान्य खिलाड़ी आईडी।");
    }
    const allowed = await canViewTargetUser(actor, query.playerId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch bet history access denied.",
        "अन्य ब्रांच की बेट इतिहास देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
    where = { playerId: query.playerId };
  } else if (actor.role !== "MASTER_ADMIN") {
    const descendants = await prisma.userHierarchyPath.findMany({
      where: { ancestorId: actor.userId, depth: { gt: 0 } },
      select: { descendantId: true },
    });
    where = { playerId: { in: descendants.map((d) => d.descendantId) } };
  }

  if (query.marketType) {
    where.betType = query.marketType as unknown as BetType;
  }
  if (query.status) {
    where.status = query.status;
  }
  if (query.from || query.to) {
    const placedAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) placedAt.gte = d;
    }
    if (query.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) placedAt.lte = d;
    }
    if (Object.keys(placedAt).length > 0) where.placedAt = placedAt;
  }

  const [total, bets] = await Promise.all([
    prisma.bet.count({ where }),
    prisma.bet.findMany({
      where,
      orderBy: [{ placedAt: "desc" }],
      skip,
      take: limit,
      include: {
        player: { select: { id: true, username: true, fullName: true } },
        market: { select: { id: true, eventName: true, marketType: true, status: true } },
      },
    }),
  ]);

  return {
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    bets: bets.map((b) => ({
      id: b.id,
      betRef: b.betRef,
      player: b.player,
      market: b.market,
      selection: b.selection,
      side: b.side,
      oddsOrRun: formatMoney(b.oddsOrRun, 4),
      stake: formatMoney(b.stake, 4),
      liability: formatMoney(b.liability, 4),
      potentialProfit: formatMoney(b.potentialProfit, 4),
      status: b.status,
      playerNetPl: b.playerNetPl !== null ? formatMoney(b.playerNetPl, 4) : null,
      placedAt: b.placedAt.toISOString(),
      settledAt: b.settledAt ? b.settledAt.toISOString() : null,
    })),
  };
}

export async function queryPlSettlementReportForActor(
  actor: AuthenticatedActor,
  options?: {
    playerId?: string;
    marketType?: MarketType;
    status?: PLSettlementStatus;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }
) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Player accounts do not have access to hierarchy P&L settlement reports.",
      "PLAYER अकाउंट पदानुक्रम P&L सेटलमेंट रिपोर्ट नहीं देख सकते।",
      "PLAYER_PL_REPORT_FORBIDDEN"
    );
  }

  const page = Math.max(1, options?.page ?? 1);
  const limit = Math.min(100, Math.max(1, options?.limit ?? 30));
  const skip = (page - 1) * limit;
  let betWhere: Prisma.BetWhereInput = {};

  if (options?.playerId) {
    if (!UUID_REGEX.test(options.playerId)) {
      throw new FinanceValidationError("Invalid playerId UUID.", "अमान्य खिलाड़ी आईडी।");
    }
    const allowed = await canViewTargetUser(actor, options.playerId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized P&L settlement report access denied.",
        "अन्य ब्रांच या अनधिकृत P&L रिपोर्ट देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
    betWhere = { playerId: options.playerId };
  } else if (actor.role !== "MASTER_ADMIN") {
    const descendants = await prisma.userHierarchyPath.findMany({
      where: { ancestorId: actor.userId, depth: { gt: 0 } },
      select: { descendantId: true },
    });
    betWhere = { playerId: { in: descendants.map((d) => d.descendantId) } };
  }

  if (options?.marketType) {
    betWhere.betType = options.marketType as unknown as BetType;
  }

  const settledAtFilter: Prisma.DateTimeFilter = {};
  if (options?.from) {
    const d = new Date(options.from);
    if (!Number.isNaN(d.getTime())) settledAtFilter.gte = d;
  }
  if (options?.to) {
    const d = new Date(options.to);
    if (!Number.isNaN(d.getTime())) settledAtFilter.lte = d;
  }

  const rows = await prisma.pLSettlement.findMany({
    where: {
      bet: betWhere,
      ...(options?.status ? { status: options.status } : {}),
      ...(Object.keys(settledAtFilter).length > 0 ? { settledAt: settledAtFilter } : {}),
    },
    orderBy: [{ settledAt: "desc" }],
    skip,
    take: limit,
    include: {
      bet: {
        select: {
          id: true,
          betRef: true,
          selection: true,
          side: true,
          stake: true,
          status: true,
          player: { select: { id: true, username: true, fullName: true } },
          market: { select: { id: true, eventName: true, marketType: true } },
          plSnapshot: { select: { snapshotHash: true, chain: true, createdAt: true } },
        },
      },
      marketSettlement: {
        select: { id: true, settlementKey: true, declaredResult: true },
      },
      financialTransaction: {
        select: { id: true, transactionRef: true, status: true },
      },
      distributions: {
        orderBy: [{ role: "asc" }],
        include: {
          beneficiary: { select: { id: true, username: true, fullName: true } },
        },
      },
    },
  });

  const actorLevel = ROLE_LEVEL[actor.role];
  const latestRecon = await prisma.reconciliationRun.findFirst({
    orderBy: { runAt: "desc" },
    select: { id: true, status: true, discrepanciesCount: true, runAt: true },
  });

  let actorTotalRetainedNet = ZERO_DECIMAL;
  let scopedPlayerNetPlTotal = ZERO_DECIMAL;

  const settlements = rows.map((row) => {
    const isActiveSettlement = row.status === "POSTED";
    const pNet = toMoneyDecimal(row.playerNetPl);
    if (isActiveSettlement) {
      scopedPlayerNetPlTotal = scopedPlayerNetPlTotal.plus(pNet);
    }

    // Filter hierarchy chain levels strictly to >= actor's level (no upline leakage to downline users)
    const visibleDistributions = row.distributions
      .filter((d) => actor.role === "MASTER_ADMIN" || ROLE_LEVEL[d.role] >= actorLevel)
      .map((d) => {
        const amt = toMoneyDecimal(d.amount);
        if (isActiveSettlement && d.beneficiaryUserId === actor.userId) {
          actorTotalRetainedNet = actorTotalRetainedNet.plus(amt);
        }
        return {
          beneficiaryUserId: d.beneficiaryUserId,
          username: d.beneficiary.username,
          fullName: d.beneficiary.fullName,
          role: d.role,
          assignedPct: formatMoney(d.cumulativePct, 2),
          retainedDifferentialPct: formatMoney(d.retainedDifferentialPct, 2),
          amount: formatMoney(amt, 4),
          payableOrReceivableLabel: amt.gt(0)
            ? "Receivable / Profit"
            : amt.lt(0)
              ? "Payable / Loss"
              : "Settled Zero",
        };
      });

    const fullSnapshotChain = (row.bet.plSnapshot?.chain as unknown as SnapshotChainNode[] | undefined) ?? [];
    const scopedSnapshotChain = fullSnapshotChain.filter(
      (n) => actor.role === "MASTER_ADMIN" || ROLE_LEVEL[n.role] >= actorLevel
    );

    const is100PctReconciled = toMoneyDecimal(row.totalDistributed).eq(
      toMoneyDecimal(row.uplinePoolAmount)
    );

    return {
      id: row.id,
      settlementRef: row.settlementRef,
      status: row.status,
      settledAt: row.settledAt.toISOString(),
      bet: {
        id: row.bet.id,
        betRef: row.bet.betRef,
        selection: row.bet.selection,
        side: row.bet.side,
        stake: formatMoney(row.bet.stake, 4),
        status: row.bet.status,
        player: row.bet.player,
        market: row.bet.market,
      },
      marketSettlement: row.marketSettlement,
      ledgerTransaction: row.financialTransaction,
      playerNetPl: formatMoney(row.playerNetPl, 4),
      uplinePoolAmount: formatMoney(row.uplinePoolAmount, 4),
      totalDistributed: formatMoney(row.totalDistributed, 4),
      is100PctReconciled,
      snapshot: {
        snapshotHash: row.bet.plSnapshot?.snapshotHash ?? null,
        capturedAt: row.bet.plSnapshot?.createdAt.toISOString() ?? null,
        chain: scopedSnapshotChain,
      },
      distributions: visibleDistributions,
    };
  });

  // Load pairwise pl_net receivable/payable summary scoped to actor
  const pairwiseBalances = await prisma.parentChildBalance.findMany({
    where:
      actor.role === "MASTER_ADMIN"
        ? { OR: [{ plNet: { gt: 0 } }, { plNet: { lt: 0 } }] }
        : {
            OR: [{ parentUserId: actor.userId }, { childUserId: actor.userId }],
            NOT: { plNet: 0 },
          },
    include: {
      parent: { select: { id: true, username: true, role: true } },
      child: { select: { id: true, username: true, role: true } },
    },
  });

  return {
    actor: {
      userId: actor.userId,
      username: actor.username,
      role: actor.role,
    },
    summary: {
      settlementCount: settlements.length,
      actorTotalRetainedNet: formatMoney(actorTotalRetainedNet, 4),
      scopedPlayerNetPlTotal: formatMoney(scopedPlayerNetPlTotal, 4),
      latestReconciliation: latestRecon
        ? {
            id: latestRecon.id,
            status: latestRecon.status,
            discrepanciesCount: latestRecon.discrepanciesCount,
            runAt: latestRecon.runAt.toISOString(),
          }
        : null,
    },
    pairwisePlBalances: pairwiseBalances.map((pb) => ({
      parent: pb.parent,
      child: pb.child,
      plNet: formatMoney(pb.plNet, 4),
    })),
    settlements,
    policyMetadata: PL_POLICY_METADATA,
  };
}
