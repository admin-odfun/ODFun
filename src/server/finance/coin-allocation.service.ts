import { randomUUID } from "node:crypto";
import { Prisma, type CoinDirection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { recordAuditLog } from "@/server/audit/audit.service";
import { canViewTargetUser, DIRECT_CHILD_ROLE } from "@/server/rbac/hierarchy";
import {
  AccountStatusError,
  FinanceConflictError,
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
  InsufficientBalanceError,
} from "./errors";
import {
  getAuthorizedScopeUserIds,
  lockAccountsForUsers,
  postBalancedLedgerTransaction,
} from "./ledger.service";
import {
  formatMoney,
  generateTransactionRef,
  getAccountOperationalBalance,
  getPrimaryBucketForRole,
  hashRequestPayload,
  parsePositiveMoney,
} from "./money";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ExecuteCoinOperationInput {
  targetUserId: string;
  amount: string | number;
  direction?: CoinDirection;
  remarks?: string | null;
  idempotencyKey: string;
  endpoint?: string;
}

export async function executeCoinOperation(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: ExecuteCoinOperationInput
) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Player accounts cannot allocate or reclaim coins.",
      "प्लेयर अकाउंट कॉइन्स एलोकेट या रीक्लेम नहीं कर सकते।"
    );
  }

  const targetUserId = input.targetUserId.trim();
  const direction: CoinDirection = input.direction ?? "ALLOCATE";
  const remarks = input.remarks?.trim() ? input.remarks.trim() : null;
  const idempotencyKey = input.idempotencyKey.trim();
  const endpoint = input.endpoint ?? "POST:/api/v1/coins/allocate";

  if (direction === "RECLAIM") {
    throw new FinanceValidationError(
      "Coin reclaim is pending stakeholder confirmation (Q1) and is disabled in Phase 4.0.",
      "कॉइन रीक्लेम नियम (Q1) अभी पुष्ट नहीं है, इसलिए Phase 4.0 में यह विकल्प बंद है।",
      "RECLAIM_PENDING_CONFIRMATION"
    );
  }

  if (!UUID_REGEX.test(targetUserId)) {
    throw new FinanceValidationError(
      "Valid targetUserId UUID is required.",
      "मान्य रिसीवर यूज़र आईडी आवश्यक है।"
    );
  }

  if (targetUserId === actor.userId) {
    throw new FinanceForbiddenError(
      "Self-allocation of coins is prohibited.",
      "स्वयं को कॉइन्स एलोकेट करना वर्जित है।",
      "SELF_TRANSFER_FORBIDDEN"
    );
  }

  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new FinanceValidationError(
      "Idempotency-Key header is required (1-128 characters).",
      "Idempotency-Key हेडर आवश्यक है (1-128 अक्षर)।"
    );
  }

  if (remarks && remarks.length > 500) {
    throw new FinanceValidationError(
      "Remarks cannot exceed 500 characters.",
      "रिमार्क्स 500 अक्षरों से अधिक नहीं हो सकते।"
    );
  }

  const amount = parsePositiveMoney(input.amount);
  const requestHash = hashRequestPayload({
    targetUserId,
    amount: amount.toFixed(4),
    direction,
    remarks,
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
        "Idempotency-Key was already used with a different allocation payload.",
        "यह Idempotency-Key पहले से अलग राशि या यूज़र के साथ उपयोग की जा चुकी है।",
        "IDEMPOTENCY_CONFLICT"
      );
    }
    return {
      statusCode: existingIdempotency.responseStatus,
      body: existingIdempotency.responseBody as Record<string, unknown>,
      replayed: true,
    };
  }

  const expectedChildRole = DIRECT_CHILD_ROLE[actor.role];

  try {
    const result = await prisma.$transaction(async (tx) => {
      const [actorUser, targetUser] = await Promise.all([
        tx.user.findUnique({
          where: { id: actor.userId },
          select: { id: true, username: true, fullName: true, role: true, status: true },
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

      if (!actorUser) {
        throw new FinanceNotFoundError("Actor account not found.", "यूज़र नहीं मिला।");
      }

      if (!targetUser || targetUser.isArchived) {
        throw new FinanceNotFoundError(
          "Target user not found.",
          "लक्ष्य यूज़र नहीं मिला।",
          "USER_NOT_FOUND"
        );
      }

      if (
        targetUser.parentId !== actorUser.id ||
        targetUser.role !== expectedChildRole
      ) {
        throw new FinanceForbiddenError(
          "Coin transfers are strictly restricted to your immediate direct child role.",
          "कॉइन ट्रांसफर केवल आपके सीधे अगले डायरेक्ट चाइल्ड रोल के बीच ही मान्य है।",
          "NOT_DIRECT_CHILD"
        );
      }

      if (actorUser.status !== "ACTIVE") {
        throw new AccountStatusError(
          "Your account status must be ACTIVE to perform coin transfers.",
          "कॉइन ट्रांसफर करने के लिए आपका अकाउंट ACTIVE होना आवश्यक है।"
        );
      }

      if (targetUser.status !== "ACTIVE") {
        throw new AccountStatusError(
          `Target account ${targetUser.username} is ${targetUser.status} and cannot transact coins.`,
          `लक्ष्य अकाउंट ${targetUser.username} (${targetUser.status}) सक्रिय नहीं है।`
        );
      }

      const lockedAccounts = await lockAccountsForUsers(tx, [
        actorUser.id,
        targetUser.id,
      ]);

      const senderUser = direction === "ALLOCATE" ? actorUser : targetUser;
      const receiverUser = direction === "ALLOCATE" ? targetUser : actorUser;

      const senderAccount = lockedAccounts.get(senderUser.id)!;
      const receiverAccount = lockedAccounts.get(receiverUser.id)!;

      const senderBalanceBefore = getAccountOperationalBalance(
        senderUser.role,
        senderAccount
      );
      const receiverBalanceBefore = getAccountOperationalBalance(
        receiverUser.role,
        receiverAccount
      );

      if (senderBalanceBefore.lt(amount)) {
        throw new InsufficientBalanceError(
          direction === "ALLOCATE"
            ? "Insufficient coins available in your balance for this allocation."
            : "Target direct child does not have sufficient available balance to reclaim.",
          direction === "ALLOCATE"
            ? "इस एलोकेशन के लिए आपके अकाउंट में पर्याप्त कॉइन्स नहीं हैं।"
            : "रीक्लेम के लिए चाइल्ड अकाउंट में पर्याप्त बैलेंस नहीं है।"
        );
      }

      const senderBalanceAfter = senderBalanceBefore.minus(amount);
      const receiverBalanceAfter = receiverBalanceBefore.plus(amount);

      await tx.account.update({
        where: { userId: senderUser.id },
        data:
          senderUser.role === "PLAYER"
            ? { walletBalance: senderBalanceAfter.toFixed(4), version: { increment: 1 } }
            : { availableCoins: senderBalanceAfter.toFixed(4), version: { increment: 1 } },
      });

      await tx.account.update({
        where: { userId: receiverUser.id },
        data:
          receiverUser.role === "PLAYER"
            ? { walletBalance: receiverBalanceAfter.toFixed(4), version: { increment: 1 } }
            : { availableCoins: receiverBalanceAfter.toFixed(4), version: { increment: 1 } },
      });

      const coinNetDelta = direction === "ALLOCATE" ? amount : amount.negated();
      await tx.parentChildBalance.upsert({
        where: {
          parentUserId_childUserId: {
            parentUserId: actorUser.id,
            childUserId: targetUser.id,
          },
        },
        create: {
          parentUserId: actorUser.id,
          childUserId: targetUser.id,
          coinNet: coinNetDelta.toFixed(4),
        },
        update: {
          coinNet: { increment: coinNetDelta.toFixed(4) },
        },
      });

      const allocationId = randomUUID();
      const transactionRef = generateTransactionRef("COIN");
      const category = direction === "ALLOCATE" ? "COIN_ALLOCATION" : "COIN_RECLAIM";
      const description =
        remarks ??
        (direction === "ALLOCATE"
          ? `Allocated ${formatMoney(amount, 2)} coins from ${actorUser.username} to ${targetUser.username}`
          : `Reclaimed ${formatMoney(amount, 2)} coins from ${targetUser.username} to ${actorUser.username}`);

      const { transaction: financialTx } = await postBalancedLedgerTransaction(tx, {
        transactionRef,
        category,
        referenceType: "COIN_ALLOCATION",
        referenceId: allocationId,
        description,
        idempotencyKey: `tx:${idempotencyKey}:${actorUser.id}`,
        createdBy: actorUser.id,
        lines: [
          {
            accountScope: "USER",
            accountUserId: senderUser.id,
            counterpartyUserId: receiverUser.id,
            direction: "DEBIT",
            bucket: getPrimaryBucketForRole(senderUser.role),
            amount,
            bucketBalanceAfter: senderBalanceAfter,
          },
          {
            accountScope: "USER",
            accountUserId: receiverUser.id,
            counterpartyUserId: senderUser.id,
            direction: "CREDIT",
            bucket: getPrimaryBucketForRole(receiverUser.role),
            amount,
            bucketBalanceAfter: receiverBalanceAfter,
          },
        ],
      });

      const allocation = await tx.coinAllocation.create({
        data: {
          id: allocationId,
          transactionRef,
          idempotencyKey: `alloc:${idempotencyKey}:${actorUser.id}`,
          financialTransactionId: financialTx.id,
          fromUserId: senderUser.id,
          toUserId: receiverUser.id,
          amount: amount.toFixed(4),
          direction,
          remarks,
          createdBy: actorUser.id,
        },
      });

      await recordAuditLog(tx, {
        actorUserId: actorUser.id,
        actorRole: actorUser.role,
        action: direction === "ALLOCATE" ? "COIN_ALLOCATED" : "COIN_RECLAIMED",
        targetType: "COIN_ALLOCATION",
        targetId: allocation.id,
        beforeState: {
          senderUserId: senderUser.id,
          senderBalance: formatMoney(senderBalanceBefore, 4),
          receiverUserId: receiverUser.id,
          receiverBalance: formatMoney(receiverBalanceBefore, 4),
        },
        afterState: {
          transactionRef,
          financialTransactionId: financialTx.id,
          amount: formatMoney(amount, 4),
          direction,
          senderUserId: senderUser.id,
          senderBalance: formatMoney(senderBalanceAfter, 4),
          receiverUserId: receiverUser.id,
          receiverBalance: formatMoney(receiverBalanceAfter, 4),
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      const responseBody = {
        allocation: {
          id: allocation.id,
          transactionId: financialTx.id,
          transactionRef: allocation.transactionRef,
          direction: allocation.direction,
          amount: formatMoney(allocation.amount, 4),
          remarks: allocation.remarks,
          createdAt: allocation.createdAt.toISOString(),
          fromUser: {
            id: senderUser.id,
            username: senderUser.username,
            fullName: senderUser.fullName,
            role: senderUser.role,
            balanceAfter: formatMoney(senderBalanceAfter, 4),
          },
          toUser: {
            id: receiverUser.id,
            username: receiverUser.username,
            fullName: receiverUser.fullName,
            role: receiverUser.role,
            balanceAfter: formatMoney(receiverBalanceAfter, 4),
          },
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
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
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
            "Idempotency-Key conflict under concurrent request.",
            "समानांतर अनुरोध में Idempotency-Key टकराव हुआ।",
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
        "Duplicate coin allocation blocked by idempotency constraint.",
        "डुप्लिकेट कॉइन एलोकेशन को ब्लॉक किया गया।",
        "DUPLICATE_ALLOCATION"
      );
    }
    throw err;
  }
}

export interface ListCoinAllocationsQuery {
  userId?: string;
  direction?: CoinDirection;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export async function listCoinAllocationsForActor(
  actor: AuthenticatedActor,
  query: ListCoinAllocationsQuery
) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.CoinAllocationWhereInput = {};

  if (query.userId) {
    const allowed = await canViewTargetUser(actor, query.userId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch coin allocation history access is denied.",
        "अन्य branch का कॉइन एलोकेशन इतिहास देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
    where.OR = [{ fromUserId: query.userId }, { toUserId: query.userId }];
  } else {
    const authorizedIds = await getAuthorizedScopeUserIds(actor);
    if (authorizedIds !== null) {
      where.OR = [
        { fromUserId: { in: authorizedIds } },
        { toUserId: { in: authorizedIds } },
      ];
    }
  }

  if (query.direction) {
    where.direction = query.direction;
  }

  if (query.from || query.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (query.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }
    if (Object.keys(createdAt).length > 0) where.createdAt = createdAt;
  }

  const [total, rows] = await Promise.all([
    prisma.coinAllocation.count({ where }),
    prisma.coinAllocation.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: limit,
      include: {
        fromUser: { select: { id: true, username: true, fullName: true, role: true } },
        toUser: { select: { id: true, username: true, fullName: true, role: true } },
        financialTransaction: { select: { id: true, status: true } },
      },
    }),
  ]);

  return {
    allocations: rows.map((row) => ({
      id: row.id,
      transactionId: row.financialTransactionId,
      transactionRef: row.transactionRef,
      transactionStatus: row.financialTransaction?.status ?? "POSTED",
      direction: row.direction,
      amount: formatMoney(row.amount, 4),
      remarks: row.remarks,
      fromUser: row.fromUser,
      toUser: row.toUser,
      createdAt: row.createdAt.toISOString(),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getCoinAllocationDetailForActor(
  actor: AuthenticatedActor,
  allocationId: string
) {
  if (!UUID_REGEX.test(allocationId.trim())) {
    throw new FinanceValidationError(
      "Valid allocationId UUID is required.",
      "मान्य एलोकेशन आईडी आवश्यक है।"
    );
  }

  const row = await prisma.coinAllocation.findUnique({
    where: { id: allocationId.trim() },
    include: {
      fromUser: { select: { id: true, username: true, fullName: true, role: true } },
      toUser: { select: { id: true, username: true, fullName: true, role: true } },
      creator: { select: { id: true, username: true, fullName: true, role: true } },
      financialTransaction: { select: { id: true, status: true, transactionRef: true } },
    },
  });

  if (!row) {
    throw new FinanceNotFoundError(
      "Coin allocation record not found.",
      "कॉइन एलोकेशन रिकॉर्ड नहीं मिला।"
    );
  }

  const authorizedIds = await getAuthorizedScopeUserIds(actor);
  if (
    authorizedIds !== null &&
    !authorizedIds.includes(row.fromUserId) &&
    !authorizedIds.includes(row.toUserId)
  ) {
    throw new FinanceForbiddenError(
      "Cross-branch coin allocation access is denied.",
      "अन्य branch का कॉइन एलोकेशन देखना मना है।",
      "BRANCH_FORBIDDEN"
    );
  }

  return {
    allocation: {
      id: row.id,
      transactionId: row.financialTransactionId,
      transactionRef: row.transactionRef,
      transactionStatus: row.financialTransaction?.status ?? "POSTED",
      direction: row.direction,
      amount: formatMoney(row.amount, 4),
      remarks: row.remarks,
      fromUser: row.fromUser,
      toUser: row.toUser,
      createdBy: row.creator,
      createdAt: row.createdAt.toISOString(),
    },
  };
}
