import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { recordAuditLog } from "@/server/audit/audit.service";
import {
  AccountStatusError,
  FinanceConflictError,
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
} from "./errors";
import {
  getTransactionDetailForActor,
  lockAccountsForUsers,
  postBalancedLedgerTransaction,
} from "./ledger.service";
import {
  ZERO_DECIMAL,
  formatMoney,
  generateTransactionRef,
  hashRequestPayload,
  parsePositiveMoney,
  toMoneyDecimal,
} from "./money";

export interface ExecuteCoinSupplyInput {
  amount: string | number;
  reason?: string | null;
  idempotencyKey: string;
  endpoint?: string;
}

export async function executeCoinSupply(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: ExecuteCoinSupplyInput
) {
  if (actor.role !== "MASTER_ADMIN") {
    throw new FinanceForbiddenError(
      "Only Master Admin can perform manual Coin Supply.",
      "केवल मास्टर एडमिन ही मैनुअल कॉइन सप्लाई कर सकते हैं।"
    );
  }

  const idempotencyKey = input.idempotencyKey.trim();
  const reason = input.reason?.trim() ? input.reason.trim() : null;
  const endpoint = input.endpoint ?? "POST:/api/v1/coins/supply";

  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new FinanceValidationError(
      "Idempotency-Key header is required (1-128 characters).",
      "Idempotency-Key हेडर आवश्यक है (1-128 अक्षर)।"
    );
  }

  if (reason && reason.length > 500) {
    throw new FinanceValidationError(
      "Reason/note cannot exceed 500 characters.",
      "कारण या नोट 500 अक्षरों से अधिक नहीं हो सकता।"
    );
  }

  const amount = parsePositiveMoney(input.amount);
  const requestHash = hashRequestPayload({
    actorUserId: actor.userId,
    amount: amount.toFixed(4),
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
        "Idempotency-Key was already used with a different Coin Supply payload.",
        "यह Idempotency-Key पहले से अलग कॉइन सप्लाई राशि या नोट के साथ उपयोग हो चुकी है।",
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
      const masterUser = await tx.user.findUnique({
        where: { id: actor.userId },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          status: true,
        },
      });

      if (!masterUser) {
        throw new FinanceNotFoundError(
          "Master Admin account not found.",
          "मास्टर एडमिन अकाउंट नहीं मिला।",
          "USER_NOT_FOUND"
        );
      }

      if (masterUser.role !== "MASTER_ADMIN") {
        throw new FinanceForbiddenError(
          "Only Master Admin can add Coins manually.",
          "केवल मास्टर एडमिन ही कॉइन जोड़ सकते हैं।"
        );
      }

      if (masterUser.status !== "ACTIVE") {
        throw new AccountStatusError(
          "Master Admin account must be ACTIVE to issue Coin Supply.",
          "कॉइन सप्लाई के लिए आपका अकाउंट ACTIVE होना आवश्यक है।"
        );
      }

      const locked = await lockAccountsForUsers(tx, [masterUser.id]);
      const account = locked.get(masterUser.id)!;
      const balanceBefore = toMoneyDecimal(account.availableCoins);
      const balanceAfter = balanceBefore.plus(amount);

      await tx.account.update({
        where: { userId: masterUser.id },
        data: {
          availableCoins: balanceAfter.toFixed(4),
          version: { increment: 1 },
        },
      });

      const supplyRefId = randomUUID();
      const transactionRef = generateTransactionRef("SUP");
      const description =
        reason ?? `Master Admin manual coin supply (+${formatMoney(amount, 2)} Coins)`;

      const { transaction } = await postBalancedLedgerTransaction(tx, {
        transactionRef,
        category: "COIN_SUPPLY",
        referenceType: "COIN_SUPPLY",
        referenceId: supplyRefId,
        description,
        idempotencyKey: `sup:${idempotencyKey}:${masterUser.id}`,
        createdBy: masterUser.id,
        lines: [
          {
            accountScope: "SYSTEM_TREASURY",
            accountUserId: null,
            counterpartyUserId: masterUser.id,
            direction: "DEBIT",
            bucket: "COINS",
            amount,
            bucketBalanceAfter: ZERO_DECIMAL,
          },
          {
            accountScope: "USER",
            accountUserId: masterUser.id,
            counterpartyUserId: null,
            direction: "CREDIT",
            bucket: "COINS",
            amount,
            bucketBalanceAfter: balanceAfter,
          },
        ],
      });

      await recordAuditLog(tx, {
        actorUserId: masterUser.id,
        actorRole: masterUser.role,
        action: "COIN_SUPPLY_CREDITED",
        targetType: "FINANCIAL_TRANSACTION",
        targetId: transaction.id,
        beforeState: {
          availableCoins: formatMoney(balanceBefore, 4),
        },
        afterState: {
          transactionId: transaction.id,
          transactionRef: transaction.transactionRef,
          amount: formatMoney(amount, 4),
          reason,
          availableCoins: formatMoney(balanceAfter, 4),
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      const responseBody = {
        supply: {
          transactionId: transaction.id,
          transactionRef: transaction.transactionRef,
          category: transaction.category,
          status: transaction.status,
          amount: formatMoney(amount, 4),
          reason,
          balanceBefore: formatMoney(balanceBefore, 4),
          balanceAfter: formatMoney(balanceAfter, 4),
          createdBy: {
            id: masterUser.id,
            username: masterUser.username,
            fullName: masterUser.fullName,
            role: masterUser.role,
          },
          createdAt: transaction.createdAt.toISOString(),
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
          responseBody: responseBody as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        update: {
          requestHash,
          responseStatus: 201,
          responseBody: responseBody as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      return { statusCode: 201, body: responseBody, replayed: false };
    });

    return result;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const raced = await prisma.idempotencyRecord.findUnique({
        where: {
          actorUserId_endpoint_idempotencyKey: {
            actorUserId: actor.userId,
            endpoint,
            idempotencyKey,
          },
        },
      });
      if (raced) {
        if (raced.requestHash !== requestHash) {
          throw new FinanceConflictError(
            "Idempotency-Key conflict under concurrent Coin Supply request.",
            "समानांतर कॉइन सप्लाई अनुरोध में Idempotency-Key टकराव हुआ।",
            "IDEMPOTENCY_CONFLICT"
          );
        }
        return {
          statusCode: raced.responseStatus,
          body: raced.responseBody as Record<string, unknown>,
          replayed: true,
        };
      }
      throw new FinanceConflictError(
        "Duplicate Coin Supply request blocked.",
        "डुप्लिकेट कॉइन सप्लाई अनुरोध को ब्लॉक किया गया।",
        "DUPLICATE_SUPPLY"
      );
    }
    throw err;
  }
}

export interface ListCoinSupplyQuery {
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export async function listCoinSupplyHistory(
  actor: AuthenticatedActor,
  query: ListCoinSupplyQuery = {}
) {
  if (actor.role !== "MASTER_ADMIN") {
    throw new FinanceForbiddenError(
      "Only Master Admin can view Coin Supply history.",
      "केवल मास्टर एडमिन ही कॉइन सप्लाई इतिहास देख सकते हैं।"
    );
  }

  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.FinancialTransactionWhereInput = {
    category: "COIN_SUPPLY",
  };

  if (query.search?.trim()) {
    const q = query.search.trim();
    where.OR = [
      { transactionRef: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }

  if (query.from || query.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      const d = new Date(query.from);
      if (Number.isNaN(d.getTime())) {
        throw new FinanceValidationError("Invalid from date.", "प्रारंभिक दिनांक अमान्य है।");
      }
      createdAt.gte = d;
    }
    if (query.to) {
      const d = new Date(query.to);
      if (Number.isNaN(d.getTime())) {
        throw new FinanceValidationError("Invalid to date.", "अंतिम दिनांक अमान्य है।");
      }
      createdAt.lte = d;
    }
    where.createdAt = createdAt;
  }

  const [total, rows, postedSum] = await Promise.all([
    prisma.financialTransaction.count({ where }),
    prisma.financialTransaction.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: limit,
      include: {
        creator: {
          select: { id: true, username: true, fullName: true, role: true },
        },
        reversedByTransaction: {
          select: { id: true, transactionRef: true },
        },
      },
    }),
    prisma.financialTransaction.aggregate({
      where: { category: "COIN_SUPPLY", status: "POSTED" },
      _sum: { totalCredit: true },
    }),
  ]);

  return {
    items: rows.map((row) => ({
      transactionId: row.id,
      transactionRef: row.transactionRef,
      category: row.category,
      status: row.status,
      amount: formatMoney(row.totalCredit, 4),
      description: row.description,
      createdBy: row.creator,
      reversedByTransaction: row.reversedByTransaction,
      createdAt: row.createdAt.toISOString(),
    })),
    totalActiveSupplied: formatMoney(toMoneyDecimal(postedSum._sum.totalCredit), 4),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getCoinSupplyDetail(
  actor: AuthenticatedActor,
  transactionIdOrRef: string
) {
  if (actor.role !== "MASTER_ADMIN") {
    throw new FinanceForbiddenError(
      "Only Master Admin can view Coin Supply transaction details.",
      "केवल मास्टर एडमिन ही कॉइन सप्लाई ट्रांजैक्शन विवरण देख सकते हैं।"
    );
  }

  const detail = await getTransactionDetailForActor(actor, transactionIdOrRef);
  if (detail.transaction.category !== "COIN_SUPPLY") {
    throw new FinanceNotFoundError(
      "Coin Supply transaction not found.",
      "कॉइन सप्लाई ट्रांजैक्शन नहीं मिला।",
      "COIN_SUPPLY_NOT_FOUND"
    );
  }
  return detail;
}
