import { randomUUID } from "node:crypto";
import {
  Prisma,
  type FinancialTransactionStatus,
  type LedgerAccountScope,
  type LedgerBucket,
  type LedgerCategory,
  type LedgerDirection,
  type UserRole,
} from "@prisma/client";
import type { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { recordAuditLog } from "@/server/audit/audit.service";
import { canViewTargetUser } from "@/server/rbac/hierarchy";
import {
  FinanceConflictError,
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
  InsufficientBalanceError,
  LedgerImbalanceError,
} from "./errors";
import {
  ZERO_DECIMAL,
  formatMoney,
  generateTransactionRef,
  getAccountOperationalBalance,
  getPrimaryBucketForRole,
  hashRequestPayload,
  toMoneyDecimal,
} from "./money";

export interface LedgerPostingLineInput {
  accountScope: LedgerAccountScope;
  accountUserId: string | null;
  counterpartyUserId?: string | null;
  direction: LedgerDirection;
  bucket: LedgerBucket;
  amount: Decimal;
  bucketBalanceAfter: Decimal;
  reversesEntryId?: bigint | null;
}

export interface BalancedTransactionInput {
  transactionId?: string;
  transactionRef?: string;
  entryGroupId?: string;
  category: LedgerCategory;
  referenceType: string;
  referenceId: string;
  reversesTransactionId?: string | null;
  description?: string | null;
  idempotencyKey: string;
  createdBy: string | null;
  lines: LedgerPostingLineInput[];
}

export interface LockedAccountRow {
  userId: string;
  availableCoins: Prisma.Decimal;
  walletBalance: Prisma.Decimal;
  exposureLocked: Prisma.Decimal;
  version: bigint;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const REVERSIBLE_PHASE4_CATEGORIES = new Set<LedgerCategory>([
  "COIN_ALLOCATION",
  "COIN_RECLAIM",
  "OPENING_BALANCE",
  "COIN_SUPPLY",
  "CASH_SETTLEMENT",
  "PL_SHARE",
  "MATCH_COMMISSION",
  "SESSION_COMMISSION",
  "CASINO_COMMISSION",
]);

const PL_SETTLEMENT_ROLE_ORDER: Record<UserRole, number> = {
  MASTER_ADMIN: 0,
  MASTER: 1,
  SUPER_AGENT: 2,
  AGENT: 3,
  PLAYER: 4,
};

export function validateBalancedPostingLines(lines: LedgerPostingLineInput[]): {
  totalDebit: Decimal;
  totalCredit: Decimal;
} {
  if (lines.length < 2) {
    throw new LedgerImbalanceError(
      "A double-entry transaction requires at least two ledger lines."
    );
  }

  let totalDebit = ZERO_DECIMAL;
  let totalCredit = ZERO_DECIMAL;

  for (const line of lines) {
    if (!line.amount.isFinite() || line.amount.lte(0)) {
      throw new LedgerImbalanceError("Every ledger entry line amount must be positive.");
    }
    if (!line.bucketBalanceAfter.isFinite()) {
      throw new LedgerImbalanceError("Ledger entry balance snapshot must be finite.");
    }
    if (line.accountScope === "USER") {
      if (!line.accountUserId) {
        throw new LedgerImbalanceError("USER ledger lines require accountUserId.");
      }
      if (
        (line.bucket === "COINS" || line.bucket === "WALLET") &&
        line.bucketBalanceAfter.lt(0)
      ) {
        throw new InsufficientBalanceError(
          "Operational account balance cannot go below zero.",
          "अकाउंट बैलेंस शून्य से कम नहीं हो सकता।"
        );
      }
    } else if (line.accountScope === "SYSTEM_TREASURY" && line.accountUserId !== null) {
      throw new LedgerImbalanceError(
        "SYSTEM_TREASURY ledger lines must have null accountUserId."
      );
    }

    if (line.direction === "DEBIT") {
      totalDebit = totalDebit.plus(line.amount);
    } else {
      totalCredit = totalCredit.plus(line.amount);
    }
  }

  const normalizedDebit = totalDebit.toDecimalPlaces(4);
  const normalizedCredit = totalCredit.toDecimalPlaces(4);

  if (!normalizedDebit.eq(normalizedCredit) || normalizedDebit.lte(0)) {
    throw new LedgerImbalanceError(
      `Unbalanced ledger posting: DEBIT=${normalizedDebit.toFixed(4)} vs CREDIT=${normalizedCredit.toFixed(4)}.`
    );
  }

  return {
    totalDebit: normalizedDebit,
    totalCredit: normalizedCredit,
  };
}

/**
 * Acquires PostgreSQL row locks (`FOR UPDATE`) on `accounts` in deterministic ascending user_id order
 * to prevent concurrent transfer/reversal deadlocks.
 */
export async function lockAccountsForUsers(
  tx: Prisma.TransactionClient,
  userIds: string[]
): Promise<Map<string, LockedAccountRow>> {
  const sortedIds = [...new Set(userIds)].sort();
  if (sortedIds.length === 0) {
    return new Map();
  }

  const rows = await tx.$queryRaw<
    Array<{
      user_id: string;
      available_coins: Prisma.Decimal;
      wallet_balance: Prisma.Decimal;
      exposure_locked: Prisma.Decimal;
      version: bigint;
    }>
  >(Prisma.sql`
    SELECT user_id, available_coins, wallet_balance, exposure_locked, version
    FROM accounts
    WHERE user_id IN (${Prisma.join(sortedIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY user_id ASC
    FOR UPDATE
  `);

  const locked = new Map<string, LockedAccountRow>();
  for (const row of rows) {
    locked.set(row.user_id, {
      userId: row.user_id,
      availableCoins: row.available_coins,
      walletBalance: row.wallet_balance,
      exposureLocked: row.exposure_locked,
      version: row.version,
    });
  }

  for (const userId of sortedIds) {
    if (!locked.has(userId)) {
      throw new FinanceNotFoundError(
        `Financial account for user ${userId} was not found.`,
        "यूज़र का फाइनेंशियल अकाउंट नहीं मिला।",
        "ACCOUNT_NOT_FOUND"
      );
    }
  }

  return locked;
}

export async function postBalancedLedgerTransaction(
  tx: Prisma.TransactionClient,
  input: BalancedTransactionInput
) {
  const { totalDebit, totalCredit } = validateBalancedPostingLines(input.lines);
  const transactionId = input.transactionId ?? randomUUID();
  const entryGroupId = input.entryGroupId ?? randomUUID();
  const transactionRef =
    input.transactionRef ??
    generateTransactionRef(
      input.category === "OPENING_BALANCE"
        ? "OPEN"
        : input.category === "COIN_SUPPLY"
          ? "SUP"
          : input.category === "CASH_SETTLEMENT"
            ? "CASH"
            : input.category === "PL_SHARE"
              ? "PLS"
              : input.category === "BET_LOCK" || input.category === "BET_SETTLEMENT"
                ? "BET"
                : input.category === "REVERSAL"
                  ? "REV"
                  : "COIN"
    );

  const transaction = await tx.financialTransaction.create({
    data: {
      id: transactionId,
      transactionRef,
      category: input.category,
      status: "POSTED",
      totalDebit: totalDebit.toFixed(4),
      totalCredit: totalCredit.toFixed(4),
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      reversesTransactionId: input.reversesTransactionId ?? null,
      description: input.description ?? null,
      idempotencyKey: input.idempotencyKey,
      createdBy: input.createdBy,
    },
  });

  const entries = [];
  for (const line of input.lines) {
    const created = await tx.ledgerEntry.create({
      data: {
        entryGroupId,
        financialTransactionId: transaction.id,
        accountScope: line.accountScope,
        accountUserId: line.accountUserId,
        counterpartyUserId: line.counterpartyUserId ?? null,
        direction: line.direction,
        bucket: line.bucket,
        category: input.category,
        amount: line.amount.toFixed(4),
        bucketBalanceAfter: line.bucketBalanceAfter.toFixed(4),
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        reversesEntryId: line.reversesEntryId ?? null,
        idempotencyKey: input.idempotencyKey,
      },
    });
    entries.push(created);
  }

  return { transaction, entries };
}

export async function getAuthorizedScopeUserIds(actor: AuthenticatedActor): Promise<string[] | null> {
  if (actor.role === "MASTER_ADMIN") {
    return null; // Full visibility
  }
  if (actor.role === "PLAYER") {
    return [actor.userId];
  }
  const paths = await prisma.userHierarchyPath.findMany({
    where: { ancestorId: actor.userId },
    select: { descendantId: true },
  });
  return Array.from(new Set([actor.userId, ...paths.map((p) => p.descendantId)]));
}

export interface LedgerEntriesQuery {
  userId?: string;
  category?: LedgerCategory;
  direction?: LedgerDirection;
  bucket?: LedgerBucket;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export async function queryLedgerEntriesForActor(
  actor: AuthenticatedActor,
  query: LedgerEntriesQuery
) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 25));
  const skip = (page - 1) * limit;

  const where: Prisma.LedgerEntryWhereInput = {};

  if (query.userId) {
    const allowed = await canViewTargetUser(actor, query.userId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized ledger access is denied.",
        "अन्य branch या अनधिकृत लेजर देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
    where.accountScope = "USER";
    where.accountUserId = query.userId;
  } else {
    const authorizedIds = await getAuthorizedScopeUserIds(actor);
    if (authorizedIds !== null) {
      where.accountScope = "USER";
      where.accountUserId = { in: authorizedIds };
    }
  }

  if (query.category) where.category = query.category;
  if (query.direction) where.direction = query.direction;
  if (query.bucket) where.bucket = query.bucket;

  if (query.from || query.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      const fromDate = new Date(query.from);
      if (Number.isNaN(fromDate.getTime())) {
        throw new FinanceValidationError("Invalid from date filter.", "प्रारंभिक दिनांक मान्य नहीं है।");
      }
      createdAt.gte = fromDate;
    }
    if (query.to) {
      const toDate = new Date(query.to);
      if (Number.isNaN(toDate.getTime())) {
        throw new FinanceValidationError("Invalid to date filter.", "अंतिम दिनांक मान्य नहीं है।");
      }
      createdAt.lte = toDate;
    }
    where.createdAt = createdAt;
  }

  const [total, rows] = await Promise.all([
    prisma.ledgerEntry.count({ where }),
    prisma.ledgerEntry.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: limit,
      include: {
        accountUser: {
          select: { id: true, username: true, fullName: true, role: true },
        },
        counterpartyUser: {
          select: { id: true, username: true, fullName: true, role: true },
        },
        financialTransaction: {
          select: {
            id: true,
            transactionRef: true,
            status: true,
            description: true,
            reversesTransactionId: true,
          },
        },
      },
    }),
  ]);

  return {
    entries: rows.map((entry) => ({
      id: entry.id.toString(),
      entryGroupId: entry.entryGroupId,
      financialTransactionId: entry.financialTransactionId,
      transactionRef: entry.financialTransaction?.transactionRef ?? null,
      transactionStatus: entry.financialTransaction?.status ?? null,
      description: entry.financialTransaction?.description ?? null,
      accountScope: entry.accountScope,
      accountUser: entry.accountUser,
      counterpartyUser: entry.counterpartyUser,
      direction: entry.direction,
      bucket: entry.bucket,
      category: entry.category,
      amount: formatMoney(entry.amount, 4),
      bucketBalanceAfter: formatMoney(entry.bucketBalanceAfter, 4),
      referenceType: entry.referenceType,
      referenceId: entry.referenceId,
      reversesEntryId: entry.reversesEntryId ? entry.reversesEntryId.toString() : null,
      createdAt: entry.createdAt.toISOString(),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getTransactionDetailForActor(
  actor: AuthenticatedActor,
  idOrRef: string
) {
  const trimmed = idOrRef.trim();
  const isUuid = UUID_REGEX.test(trimmed);

  const txRecord = await prisma.financialTransaction.findFirst({
    where: isUuid ? { id: trimmed } : { transactionRef: trimmed },
    include: {
      creator: {
        select: { id: true, username: true, fullName: true, role: true },
      },
      reversesTransaction: {
        select: { id: true, transactionRef: true, category: true, status: true },
      },
      reversedByTransaction: {
        select: { id: true, transactionRef: true, category: true, status: true, createdAt: true },
      },
      coinAllocation: {
        include: {
          fromUser: { select: { id: true, username: true, fullName: true, role: true } },
          toUser: { select: { id: true, username: true, fullName: true, role: true } },
        },
      },
      cashTransaction: {
        include: {
          parent: { select: { id: true, username: true, fullName: true, role: true } },
          child: { select: { id: true, username: true, fullName: true, role: true } },
          payer: { select: { id: true, username: true, fullName: true, role: true } },
          receiver: { select: { id: true, username: true, fullName: true, role: true } },
          creator: { select: { id: true, username: true, fullName: true, role: true } },
        },
      },
      ledgerEntries: {
        orderBy: { id: "asc" },
        include: {
          accountUser: { select: { id: true, username: true, fullName: true, role: true } },
          counterpartyUser: { select: { id: true, username: true, fullName: true, role: true } },
        },
      },
    },
  });

  if (!txRecord) {
    throw new FinanceNotFoundError(
      "Financial transaction not found.",
      "फाइनेंशियल ट्रांजैक्शन नहीं मिला।",
      "TRANSACTION_NOT_FOUND"
    );
  }

  const authorizedIds = await getAuthorizedScopeUserIds(actor);
  const authorizedSet = authorizedIds ? new Set(authorizedIds) : null;

  if (authorizedSet !== null) {
    const participates = txRecord.ledgerEntries.some(
      (entry) =>
        entry.accountScope === "USER" &&
        entry.accountUserId !== null &&
        authorizedSet.has(entry.accountUserId)
    );
    if (!participates) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized transaction access is denied.",
        "अन्य branch या अनधिकृत ट्रांजैक्शन देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
  }

  const auditLogs =
    actor.role === "MASTER_ADMIN"
      ? await prisma.auditLog.findMany({
          where: {
            OR: [
              { targetId: txRecord.id },
              { targetId: txRecord.referenceId },
            ],
          },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: {
            id: true,
            action: true,
            actorRole: true,
            targetType: true,
            targetId: true,
            createdAt: true,
          },
        })
      : [];

  return {
    transaction: {
      id: txRecord.id,
      transactionRef: txRecord.transactionRef,
      category: txRecord.category,
      status: txRecord.status as FinancialTransactionStatus,
      totalDebit: formatMoney(txRecord.totalDebit, 4),
      totalCredit: formatMoney(txRecord.totalCredit, 4),
      referenceType: txRecord.referenceType,
      referenceId: txRecord.referenceId,
      description: txRecord.description,
      createdBy: txRecord.creator,
      createdAt: txRecord.createdAt.toISOString(),
      reversesTransaction: txRecord.reversesTransaction,
      reversedByTransaction: txRecord.reversedByTransaction
        ? {
            ...txRecord.reversedByTransaction,
            createdAt: txRecord.reversedByTransaction.createdAt.toISOString(),
          }
        : null,
      coinAllocation: txRecord.coinAllocation
        ? {
            id: txRecord.coinAllocation.id,
            transactionRef: txRecord.coinAllocation.transactionRef,
            direction: txRecord.coinAllocation.direction,
            amount: formatMoney(txRecord.coinAllocation.amount, 4),
            remarks: txRecord.coinAllocation.remarks,
            fromUser: txRecord.coinAllocation.fromUser,
            toUser: txRecord.coinAllocation.toUser,
            createdAt: txRecord.coinAllocation.createdAt.toISOString(),
          }
        : null,
      cashTransaction: txRecord.cashTransaction
        ? {
            id: txRecord.cashTransaction.id,
            transactionRef: txRecord.cashTransaction.transactionRef,
            direction: txRecord.cashTransaction.direction,
            status: txRecord.cashTransaction.status,
            paymentMethod: txRecord.cashTransaction.paymentMethod,
            externalRef: txRecord.cashTransaction.externalRef,
            amount: formatMoney(txRecord.cashTransaction.amount, 4),
            transactionDate: txRecord.cashTransaction.transactionDate.toISOString(),
            notes: txRecord.cashTransaction.notes,
            parentUser: txRecord.cashTransaction.parent,
            childUser: txRecord.cashTransaction.child,
            payerUser: txRecord.cashTransaction.payer,
            receiverUser: txRecord.cashTransaction.receiver,
            createdByUser: txRecord.cashTransaction.creator,
            createdAt: txRecord.cashTransaction.createdAt.toISOString(),
          }
        : null,
      ledgerEntries: txRecord.ledgerEntries.map((entry) => {
        const canViewBalance =
          authorizedSet === null ||
          (entry.accountScope === "USER" &&
            entry.accountUserId !== null &&
            authorizedSet.has(entry.accountUserId));

        return {
          id: entry.id.toString(),
          entryGroupId: entry.entryGroupId,
          accountScope: entry.accountScope,
          accountUser:
            entry.accountScope === "SYSTEM_TREASURY"
              ? { id: null, username: "SYSTEM_TREASURY", fullName: "System Treasury", role: null }
              : entry.accountUser,
          counterpartyUser: entry.counterpartyUser,
          direction: entry.direction,
          bucket: entry.bucket,
          category: entry.category,
          amount: formatMoney(entry.amount, 4),
          bucketBalanceAfter: canViewBalance
            ? formatMoney(entry.bucketBalanceAfter, 4)
            : null,
          isBalanceMasked: !canViewBalance,
          reversesEntryId: entry.reversesEntryId ? entry.reversesEntryId.toString() : null,
          createdAt: entry.createdAt.toISOString(),
        };
      }),
      auditLogs: auditLogs.map((log) => ({
        ...log,
        createdAt: log.createdAt.toISOString(),
      })),
    },
  };
}

export async function reverseFinancialTransaction(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: {
    transactionId: string;
    reason: string;
    idempotencyKey: string;
    endpoint?: string;
  }
) {
  if (actor.role !== "MASTER_ADMIN") {
    throw new FinanceForbiddenError(
      "Only Master Admin can reverse posted financial transactions.",
      "केवल मास्टर एडमिन ही पोस्ट किए गए ट्रांजैक्शन को रिवर्स कर सकते हैं।"
    );
  }

  const transactionId = input.transactionId.trim();
  const reason = input.reason.trim();
  const idempotencyKey = input.idempotencyKey.trim();
  const endpoint = input.endpoint ?? "POST:/api/v1/ledger/reversals";

  if (!UUID_REGEX.test(transactionId)) {
    throw new FinanceValidationError(
      "Valid transactionId UUID is required.",
      "मान्य ट्रांजैक्शन आईडी आवश्यक है।"
    );
  }
  if (reason.length < 3 || reason.length > 500) {
    throw new FinanceValidationError(
      "Reversal reason must be between 3 and 500 characters.",
      "रिवर्सल का कारण 3 से 500 अक्षरों के बीच होना चाहिए।"
    );
  }
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new FinanceValidationError(
      "Idempotency-Key header is required (1-128 chars).",
      "Idempotency-Key हेडर आवश्यक है।"
    );
  }

  const requestHash = hashRequestPayload({
    transactionId,
    reason,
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
        "Idempotency-Key already used with a different reversal payload.",
        "यह Idempotency-Key पहले से अलग विवरण के साथ उपयोग हो चुकी है।",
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
    const result = await prisma.$transaction(async (tx) => {
      // Lock transaction header first to serialize competing reversals
      const lockedTxRows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM financial_transactions WHERE id = ${transactionId}::uuid FOR UPDATE
      `);

      if (lockedTxRows.length === 0) {
        throw new FinanceNotFoundError(
          "Original financial transaction not found.",
          "मूल फाइनेंशियल ट्रांजैक्शन नहीं मिला।",
          "TRANSACTION_NOT_FOUND"
        );
      }

      const original = await tx.financialTransaction.findUniqueOrThrow({
        where: { id: transactionId },
        include: {
          reversedByTransaction: { select: { id: true, transactionRef: true } },
          coinAllocation: true,
          cashTransaction: true,
          plSettlement: {
            include: {
              distributions: true,
            },
          },
          commissionSettlement: true,
          ledgerEntries: {
            orderBy: { id: "asc" },
          },
        },
      });

      if (original.status === "REVERSED" || original.reversedByTransaction) {
        throw new FinanceConflictError(
          "This financial transaction has already been reversed.",
          "यह फाइनेंशियल ट्रांजैक्शन पहले ही रिवर्स किया जा चुका है।",
          "ALREADY_REVERSED"
        );
      }

      if (original.category === "REVERSAL") {
        throw new FinanceValidationError(
          "A reversal transaction cannot be reversed again.",
          "रिवर्सल ट्रांजैक्शन को दोबारा रिवर्स नहीं किया जा सकता।",
          "CANNOT_REVERSE_REVERSAL"
        );
      }

      if (!REVERSIBLE_PHASE4_CATEGORIES.has(original.category)) {
        throw new FinanceValidationError(
          `Reversals for category ${original.category} are not supported in Phase 4.0.`,
          `${original.category} श्रेणी का रिवर्सल इस फेज में उपलब्ध नहीं है।`,
          "UNSUPPORTED_REVERSAL_CATEGORY"
        );
      }

      const involvedUserIds = original.ledgerEntries
        .filter((e) => e.accountScope === "USER" && e.accountUserId !== null)
        .map((e) => e.accountUserId as string);

      const userRows = await tx.user.findMany({
        where: { id: { in: involvedUserIds } },
        select: { id: true, role: true },
      });
      const roleByUserId = new Map<string, UserRole>(userRows.map((u) => [u.id, u.role]));
      const lockedAccounts = await lockAccountsForUsers(tx, involvedUserIds);

      const beforeBalances: Record<string, string> = {};
      const afterBalances: Record<string, string> = {};
      const workingBalances = new Map<string, Decimal>();
      const touchedOperationalUsers = new Set<string>();
      const workingCashBalances = new Map<string, Decimal>();
      const workingPlShareBalances = new Map<string, Decimal>();
      const workingCommBalances = new Map<string, Decimal>();

      for (const [uid, acc] of lockedAccounts.entries()) {
        const role = roleByUserId.get(uid);
        if (!role) {
          throw new FinanceNotFoundError("Account owner not found.", "अकाउंट यूज़र नहीं मिला।");
        }
        const bal = getAccountOperationalBalance(role, acc);
        beforeBalances[uid] = formatMoney(bal, 4);
        workingBalances.set(uid, bal);
      }

      if (original.ledgerEntries.some((entry) => entry.bucket === "CASH" && entry.accountScope === "USER")) {
        const cashNetRows = await tx.$queryRaw<
          Array<{ account_user_id: string; net_cash: Prisma.Decimal }>
        >(Prisma.sql`
          SELECT
            account_user_id,
            COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_cash
          FROM ledger_entries
          WHERE account_scope = 'USER'
            AND bucket = 'CASH'
            AND account_user_id IN (${Prisma.join(involvedUserIds.map((id) => Prisma.sql`${id}::uuid`))})
          GROUP BY account_user_id
        `);
        for (const uid of involvedUserIds) {
          workingCashBalances.set(uid, ZERO_DECIMAL);
        }
        for (const row of cashNetRows) {
          workingCashBalances.set(row.account_user_id, toMoneyDecimal(row.net_cash));
        }
      }

      if (
        involvedUserIds.length > 0 &&
        original.ledgerEntries.some((entry) => entry.bucket === "PL_SHARE" && entry.accountScope === "USER")
      ) {
        const plNetRows = await tx.$queryRaw<
          Array<{ account_user_id: string; net_pl: Prisma.Decimal }>
        >(Prisma.sql`
          SELECT
            account_user_id,
            COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_pl
          FROM ledger_entries
          WHERE account_scope = 'USER'
            AND bucket = 'PL_SHARE'
            AND account_user_id IN (${Prisma.join(involvedUserIds.map((id) => Prisma.sql`${id}::uuid`))})
          GROUP BY account_user_id
        `);
        for (const uid of involvedUserIds) {
          workingPlShareBalances.set(uid, ZERO_DECIMAL);
        }
        for (const row of plNetRows) {
          workingPlShareBalances.set(row.account_user_id, toMoneyDecimal(row.net_pl));
        }
      }

      if (
        involvedUserIds.length > 0 &&
        original.ledgerEntries.some(
          (entry) =>
            (entry.bucket === "MATCH_COMM" ||
              entry.bucket === "SESSION_COMM" ||
              entry.bucket === "CASINO_COMM") &&
            entry.accountScope === "USER"
        )
      ) {
        const commNetRows = await tx.$queryRaw<
          Array<{ account_user_id: string; bucket: string; net_comm: Prisma.Decimal }>
        >(Prisma.sql`
          SELECT
            account_user_id,
            bucket::text AS bucket,
            COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_comm
          FROM ledger_entries
          WHERE account_scope = 'USER'
            AND bucket IN ('MATCH_COMM', 'SESSION_COMM', 'CASINO_COMM')
            AND account_user_id IN (${Prisma.join(involvedUserIds.map((id) => Prisma.sql`${id}::uuid`))})
          GROUP BY account_user_id, bucket
        `);
        for (const row of commNetRows) {
          workingCommBalances.set(`${row.account_user_id}:${row.bucket}`, toMoneyDecimal(row.net_comm));
        }
      }

      const reversalLines: LedgerPostingLineInput[] = [];

      for (const origEntry of original.ledgerEntries) {
        const amt = toMoneyDecimal(origEntry.amount);
        const reverseDir: LedgerDirection =
          origEntry.direction === "CREDIT" ? "DEBIT" : "CREDIT";

        if (origEntry.accountScope === "SYSTEM_TREASURY") {
          reversalLines.push({
            accountScope: "SYSTEM_TREASURY",
            accountUserId: null,
            counterpartyUserId: origEntry.counterpartyUserId,
            direction: reverseDir,
            bucket: origEntry.bucket,
            amount: amt,
            bucketBalanceAfter: ZERO_DECIMAL,
            reversesEntryId: origEntry.id,
          });
          continue;
        }

        const uid = origEntry.accountUserId as string;
        const role = roleByUserId.get(uid)!;

        if (origEntry.bucket === "CASH") {
          const currentCash = workingCashBalances.get(uid) ?? ZERO_DECIMAL;
          const nextCash =
            reverseDir === "CREDIT" ? currentCash.plus(amt) : currentCash.minus(amt);
          workingCashBalances.set(uid, nextCash);

          reversalLines.push({
            accountScope: "USER",
            accountUserId: uid,
            counterpartyUserId: origEntry.counterpartyUserId,
            direction: reverseDir,
            bucket: "CASH",
            amount: amt,
            bucketBalanceAfter: nextCash,
            reversesEntryId: origEntry.id,
          });
          continue;
        }

        if (origEntry.bucket === "PL_SHARE") {
          const currentPl = workingPlShareBalances.get(uid) ?? ZERO_DECIMAL;
          const nextPl =
            reverseDir === "CREDIT" ? currentPl.plus(amt) : currentPl.minus(amt);
          workingPlShareBalances.set(uid, nextPl);

          reversalLines.push({
            accountScope: "USER",
            accountUserId: uid,
            counterpartyUserId: origEntry.counterpartyUserId,
            direction: reverseDir,
            bucket: "PL_SHARE",
            amount: amt,
            bucketBalanceAfter: nextPl,
            reversesEntryId: origEntry.id,
          });
          continue;
        }

        if (
          origEntry.bucket === "MATCH_COMM" ||
          origEntry.bucket === "SESSION_COMM" ||
          origEntry.bucket === "CASINO_COMM"
        ) {
          const commKey = `${uid}:${origEntry.bucket}`;
          const currentComm = workingCommBalances.get(commKey) ?? ZERO_DECIMAL;
          const nextComm =
            reverseDir === "CREDIT" ? currentComm.plus(amt) : currentComm.minus(amt);
          workingCommBalances.set(commKey, nextComm);

          reversalLines.push({
            accountScope: "USER",
            accountUserId: uid,
            counterpartyUserId: origEntry.counterpartyUserId,
            direction: reverseDir,
            bucket: origEntry.bucket,
            amount: amt,
            bucketBalanceAfter: nextComm,
            reversesEntryId: origEntry.id,
          });
          continue;
        }

        const expectedBucket = getPrimaryBucketForRole(role);
        if (origEntry.bucket !== expectedBucket) {
          throw new FinanceValidationError(
            "Unsupported ledger bucket for Phase 4 reversal.",
            "यह लेजर बकेट रिवर्सल के लिए मान्य नहीं है।"
          );
        }

        const currentBal = workingBalances.get(uid)!;
        const nextBal =
          reverseDir === "CREDIT" ? currentBal.plus(amt) : currentBal.minus(amt);

        if (nextBal.lt(0)) {
          throw new InsufficientBalanceError(
            "Reversal cannot proceed because the recipient balance is now below the transaction amount.",
            "रिवर्सल नहीं हो सकता क्योंकि प्राप्तकर्ता का वर्तमान बैलेंस इस राशि से कम है।"
          );
        }

        touchedOperationalUsers.add(uid);
        workingBalances.set(uid, nextBal);
        afterBalances[uid] = formatMoney(nextBal, 4);

        reversalLines.push({
          accountScope: "USER",
          accountUserId: uid,
          counterpartyUserId: origEntry.counterpartyUserId,
          direction: reverseDir,
          bucket: origEntry.bucket,
          amount: amt,
          bucketBalanceAfter: nextBal,
          reversesEntryId: origEntry.id,
        });
      }

      // Persist account balance updates ONLY when operational COINS/WALLET buckets were touched
      for (const uid of touchedOperationalUsers) {
        const nextBal = workingBalances.get(uid)!;
        const role = roleByUserId.get(uid)!;
        await tx.account.update({
          where: { userId: uid },
          data:
            role === "PLAYER"
              ? { walletBalance: nextBal.toFixed(4), version: { increment: 1 } }
              : { availableCoins: nextBal.toFixed(4), version: { increment: 1 } },
        });
      }

      // Update ParentChildBalance & CashTransaction status inversely if reversing a CashTransaction
      if (original.cashTransaction) {
        const cashTx = original.cashTransaction;
        const cashAmt = toMoneyDecimal(cashTx.amount);
        const cashNetDelta =
          cashTx.direction === "CHILD_TO_PARENT" ? cashAmt.negated() : cashAmt;

        await tx.cashTransaction.update({
          where: { id: cashTx.id },
          data: { status: "REVERSED" },
        });

        await tx.parentChildBalance.upsert({
          where: {
            parentUserId_childUserId: {
              parentUserId: cashTx.parentUserId,
              childUserId: cashTx.childUserId,
            },
          },
          create: {
            parentUserId: cashTx.parentUserId,
            childUserId: cashTx.childUserId,
            cashNet: cashNetDelta.toFixed(4),
          },
          update: {
            cashNet: { increment: cashNetDelta.toFixed(4) },
          },
        });
      }

      // Update ParentChildBalance inversely if reversing a CoinAllocation
      if (original.coinAllocation) {
        const alloc = original.coinAllocation;
        const allocAmt = toMoneyDecimal(alloc.amount);
        const parentId =
          alloc.direction === "ALLOCATE" ? alloc.fromUserId : alloc.toUserId;
        const childId =
          alloc.direction === "ALLOCATE" ? alloc.toUserId : alloc.fromUserId;
        const coinNetDelta =
          alloc.direction === "ALLOCATE" ? allocAmt.negated() : allocAmt;

        await tx.parentChildBalance.upsert({
          where: {
            parentUserId_childUserId: {
              parentUserId: parentId,
              childUserId: childId,
            },
          },
          create: {
            parentUserId: parentId,
            childUserId: childId,
            coinNet: coinNetDelta.toFixed(4),
          },
          update: {
            coinNet: { increment: coinNetDelta.toFixed(4) },
          },
        });
      }

      // Update ParentChildBalance & PLSettlement status inversely if reversing a PL_SHARE settlement
      if (original.plSettlement) {
        await tx.pLSettlement.update({
          where: { id: original.plSettlement.id },
          data: { status: "REVERSED" },
        });

        const sortedDistributions = [...original.plSettlement.distributions].sort(
          (a, b) => PL_SETTLEMENT_ROLE_ORDER[a.role] - PL_SETTLEMENT_ROLE_ORDER[b.role]
        );

        let cumulativePassUp = ZERO_DECIMAL;
        for (let i = 0; i < sortedDistributions.length - 1; i++) {
          const upper = sortedDistributions[i]!;
          const lower = sortedDistributions[i + 1]!;
          cumulativePassUp = cumulativePassUp.plus(toMoneyDecimal(upper.amount));

          await tx.parentChildBalance.upsert({
            where: {
              parentUserId_childUserId: {
                parentUserId: upper.beneficiaryUserId,
                childUserId: lower.beneficiaryUserId,
              },
            },
            create: {
              parentUserId: upper.beneficiaryUserId,
              childUserId: lower.beneficiaryUserId,
              plNet: cumulativePassUp.negated().toFixed(4),
            },
            update: {
              plNet: { increment: cumulativePassUp.negated().toFixed(4) },
            },
          });
        }
      }

      if (original.commissionSettlement) {
        await tx.commissionSettlement.update({
          where: { id: original.commissionSettlement.id },
          data: { status: "REVERSED" },
        });

        for (const origEntry of original.ledgerEntries) {
          if (
            (origEntry.bucket === "MATCH_COMM" ||
              origEntry.bucket === "SESSION_COMM" ||
              origEntry.bucket === "CASINO_COMM") &&
            origEntry.direction === "DEBIT" &&
            origEntry.accountUserId &&
            origEntry.counterpartyUserId
          ) {
            const deltaRestore = toMoneyDecimal(origEntry.amount).toFixed(4);
            await tx.parentChildBalance.upsert({
              where: {
                parentUserId_childUserId: {
                  parentUserId: origEntry.accountUserId,
                  childUserId: origEntry.counterpartyUserId,
                },
              },
              create: {
                parentUserId: origEntry.accountUserId,
                childUserId: origEntry.counterpartyUserId,
                ...(origEntry.bucket === "MATCH_COMM"
                  ? { matchCommNet: deltaRestore }
                  : origEntry.bucket === "SESSION_COMM"
                    ? { sessionCommNet: deltaRestore }
                    : { casinoCommNet: deltaRestore }),
              },
              update: {
                ...(origEntry.bucket === "MATCH_COMM"
                  ? { matchCommNet: { increment: deltaRestore } }
                  : origEntry.bucket === "SESSION_COMM"
                    ? { sessionCommNet: { increment: deltaRestore } }
                    : { casinoCommNet: { increment: deltaRestore } }),
              },
            });
          }
        }
      }

      await tx.financialTransaction.update({
        where: { id: original.id },
        data: { status: "REVERSED" },
      });

      const reversalTxId = randomUUID();
      const reversalRef = generateTransactionRef("REV");

      const { transaction: reversalTx, entries: reversalEntries } =
        await postBalancedLedgerTransaction(tx, {
          transactionId: reversalTxId,
          transactionRef: reversalRef,
          category: "REVERSAL",
          referenceType: "FINANCIAL_TRANSACTION_REVERSAL",
          referenceId: original.id,
          reversesTransactionId: original.id,
          description: `Reversal of ${original.transactionRef}: ${reason}`,
          idempotencyKey: `rev:${idempotencyKey}:${actor.userId}`,
          createdBy: actor.userId,
          lines: reversalLines,
        });

      await recordAuditLog(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "LEDGER_TRANSACTION_REVERSED",
        targetType: "FINANCIAL_TRANSACTION",
        targetId: original.id,
        beforeState: {
          originalTransactionRef: original.transactionRef,
          status: original.status,
          balances: beforeBalances,
        },
        afterState: {
          originalTransactionRef: original.transactionRef,
          status: "REVERSED",
          reversalTransactionId: reversalTx.id,
          reversalTransactionRef: reversalTx.transactionRef,
          reason,
          balances: afterBalances,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      const body = {
        reversalTransaction: {
          id: reversalTx.id,
          transactionRef: reversalTx.transactionRef,
          category: reversalTx.category,
          status: reversalTx.status,
          totalDebit: formatMoney(reversalTx.totalDebit, 4),
          totalCredit: formatMoney(reversalTx.totalCredit, 4),
          reversesTransactionId: original.id,
          originalTransactionRef: original.transactionRef,
          description: reversalTx.description,
          createdAt: reversalTx.createdAt.toISOString(),
          entriesCount: reversalEntries.length,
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
          responseBody: body as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        update: {
          requestHash,
          responseStatus: 201,
          responseBody: body as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      return { statusCode: 201, body, replayed: false };
    });

    return result;
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new FinanceConflictError(
        "Duplicate reversal request blocked by database uniqueness constraint.",
        "डुप्लिकेट रिवर्सल अनुरोध को ब्लॉक कर दिया गया है।",
        "ALREADY_REVERSED"
      );
    }
    throw err;
  }
}
