import type { LedgerCategory, LedgerDirection, Prisma } from "@prisma/client";
import type { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedActor } from "@/server/auth/session";
import { canViewTargetUser, DIRECT_CHILD_ROLE } from "@/server/rbac/hierarchy";
import {
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
} from "./errors";
import {
  ZERO_DECIMAL,
  formatMoney,
  getAccountOperationalBalance,
  getPrimaryBucketForRole,
  toMoneyDecimal,
} from "./money";

export interface WalletSummary {
  user: {
    id: string;
    username: string;
    fullName: string;
    role: string;
    status: string;
  };
  currency: "COINS";
  coinParity: "Coins Only";
  bucket: "COINS" | "WALLET";
  openingBalance: string;
  coinsSupplied: string;
  coinsReceived: string;
  coinsAllocated: string;
  coinsUsed: string;
  coinsReclaimedIn: string;
  coinsReclaimedOut: string;
  reversalCreditTotal: string;
  reversalDebitTotal: string;
  creditTotal: string;
  debitTotal: string;
  availableBalance: string;
  exposureLocked: string;
  ledgerComputedBalance: string;
  isBalanced: boolean;
  accountVersion: string;
  updatedAt: string;
}

export async function getWalletSummaryForActor(
  actor: AuthenticatedActor,
  targetUserId?: string
): Promise<WalletSummary> {
  const resolvedUserId = targetUserId ?? actor.userId;

  if (resolvedUserId !== actor.userId) {
    const allowed = await canViewTargetUser(actor, resolvedUserId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized wallet access is denied.",
        "अन्य branch या अनधिकृत वॉलेट देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: resolvedUserId },
    include: { account: true },
  });

  if (!user || !user.account) {
    throw new FinanceNotFoundError(
      "Wallet account not found.",
      "वॉलेट अकाउंट नहीं मिला।",
      "ACCOUNT_NOT_FOUND"
    );
  }

  const primaryBucket = getPrimaryBucketForRole(user.role);
  const grouped = await prisma.ledgerEntry.groupBy({
    by: ["direction", "category"],
    where: {
      accountScope: "USER",
      accountUserId: user.id,
      bucket: primaryBucket,
    },
    _sum: {
      amount: true,
    },
  });

  const sumBy = (direction: LedgerDirection, category?: LedgerCategory): Decimal => {
    let total = ZERO_DECIMAL;
    for (const row of grouped) {
      if (row.direction === direction && (!category || row.category === category)) {
        total = total.plus(toMoneyDecimal(row._sum.amount));
      }
    }
    return total;
  };

  const openingCredit = sumBy("CREDIT", "OPENING_BALANCE");
  const openingDebit = sumBy("DEBIT", "OPENING_BALANCE");
  const openingBalance = openingCredit.minus(openingDebit);

  const coinsSupplied = sumBy("CREDIT", "COIN_SUPPLY").minus(sumBy("DEBIT", "COIN_SUPPLY"));
  const coinsReceived = sumBy("CREDIT", "COIN_ALLOCATION");
  const coinsAllocated = sumBy("DEBIT", "COIN_ALLOCATION");
  const coinsUsed = sumBy("DEBIT", "BET_LOCK").plus(sumBy("DEBIT", "BET_SETTLEMENT"));
  const coinsReclaimedIn = sumBy("CREDIT", "COIN_RECLAIM");
  const coinsReclaimedOut = sumBy("DEBIT", "COIN_RECLAIM");
  const reversalCreditTotal = sumBy("CREDIT", "REVERSAL");
  const reversalDebitTotal = sumBy("DEBIT", "REVERSAL");

  const creditTotal = sumBy("CREDIT");
  const debitTotal = sumBy("DEBIT");
  const ledgerComputedBalance = creditTotal.minus(debitTotal);
  const availableBalance = getAccountOperationalBalance(user.role, user.account);
  const exposureLocked = toMoneyDecimal(user.account.exposureLocked);

  return {
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
    },
    currency: "COINS",
    coinParity: "Coins Only",
    bucket: primaryBucket === "WALLET" ? "WALLET" : "COINS",
    openingBalance: formatMoney(openingBalance, 4),
    coinsSupplied: formatMoney(coinsSupplied, 4),
    coinsReceived: formatMoney(coinsReceived, 4),
    coinsAllocated: formatMoney(coinsAllocated, 4),
    coinsUsed: formatMoney(coinsUsed, 4),
    coinsReclaimedIn: formatMoney(coinsReclaimedIn, 4),
    coinsReclaimedOut: formatMoney(coinsReclaimedOut, 4),
    reversalCreditTotal: formatMoney(reversalCreditTotal, 4),
    reversalDebitTotal: formatMoney(reversalDebitTotal, 4),
    creditTotal: formatMoney(creditTotal, 4),
    debitTotal: formatMoney(debitTotal, 4),
    availableBalance: formatMoney(availableBalance, 4),
    exposureLocked: formatMoney(exposureLocked, 4),
    ledgerComputedBalance: formatMoney(ledgerComputedBalance, 4),
    isBalanced: ledgerComputedBalance.eq(availableBalance),
    accountVersion: user.account.version.toString(),
    updatedAt: user.account.updatedAt.toISOString(),
  };
}

export interface WalletTransactionsQuery {
  userId?: string;
  direction?: LedgerDirection;
  category?: LedgerCategory;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export async function getWalletTransactionsForActor(
  actor: AuthenticatedActor,
  query: WalletTransactionsQuery
) {
  const resolvedUserId = query.userId ?? actor.userId;

  if (resolvedUserId !== actor.userId) {
    const allowed = await canViewTargetUser(actor, resolvedUserId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized transaction history is denied.",
        "अन्य branch या अनधिकृत ट्रांजैक्शन इतिहास देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: resolvedUserId },
    select: { id: true, role: true },
  });
  if (!targetUser) {
    throw new FinanceNotFoundError("User not found.", "यूज़र नहीं मिला।", "USER_NOT_FOUND");
  }

  const primaryBucket = getPrimaryBucketForRole(targetUser.role);
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.LedgerEntryWhereInput = {
    accountScope: "USER",
    accountUserId: resolvedUserId,
    bucket: primaryBucket,
  };

  if (query.direction) where.direction = query.direction;
  if (query.category) where.category = query.category;

  if (query.from || query.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      const fromDate = new Date(query.from);
      if (Number.isNaN(fromDate.getTime())) {
        throw new FinanceValidationError("Invalid from date.", "प्रारंभिक दिनांक अमान्य है।");
      }
      createdAt.gte = fromDate;
    }
    if (query.to) {
      const toDate = new Date(query.to);
      if (Number.isNaN(toDate.getTime())) {
        throw new FinanceValidationError("Invalid to date.", "अंतिम दिनांक अमान्य है।");
      }
      createdAt.lte = toDate;
    }
    where.createdAt = createdAt;
  }

  const [total, entries] = await Promise.all([
    prisma.ledgerEntry.count({ where }),
    prisma.ledgerEntry.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: limit,
      include: {
        counterpartyUser: {
          select: { id: true, username: true, fullName: true, role: true },
        },
        financialTransaction: {
          select: {
            id: true,
            transactionRef: true,
            status: true,
            description: true,
          },
        },
      },
    }),
  ]);

  return {
    userId: resolvedUserId,
    bucket: primaryBucket,
    transactions: entries.map((entry) => ({
      id: entry.id.toString(),
      financialTransactionId: entry.financialTransactionId,
      transactionRef: entry.financialTransaction?.transactionRef ?? null,
      transactionStatus: entry.financialTransaction?.status ?? "POSTED",
      description: entry.financialTransaction?.description ?? null,
      direction: entry.direction,
      category: entry.category,
      bucket: entry.bucket,
      amount: formatMoney(entry.amount, 4),
      balanceAfter: formatMoney(entry.bucketBalanceAfter, 4),
      counterparty: entry.counterpartyUser,
      referenceType: entry.referenceType,
      referenceId: entry.referenceId,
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

export async function listDirectChildrenCoinAccounts(actor: AuthenticatedActor) {
  const childRole = DIRECT_CHILD_ROLE[actor.role];
  if (!childRole) {
    return [];
  }

  const children = await prisma.user.findMany({
    where: {
      parentId: actor.userId,
      role: childRole,
      isArchived: false,
    },
    orderBy: [{ createdAt: "desc" }],
    include: {
      account: {
        select: {
          availableCoins: true,
          walletBalance: true,
          exposureLocked: true,
          updatedAt: true,
        },
      },
    },
  });

  return children.map((child) => ({
    id: child.id,
    username: child.username,
    fullName: child.fullName,
    role: child.role,
    status: child.status,
    availableBalance: child.account
      ? formatMoney(getAccountOperationalBalance(child.role, child.account), 4)
      : "0.0000",
    exposureLocked: child.account
      ? formatMoney(child.account.exposureLocked, 4)
      : "0.0000",
    updatedAt: child.account?.updatedAt.toISOString() ?? child.updatedAt.toISOString(),
  }));
}
