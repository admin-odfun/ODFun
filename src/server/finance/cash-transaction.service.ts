import { randomUUID } from "node:crypto";
import {
  Prisma,
  type CashDirection,
  type CashPaymentMethod,
  type CashTransactionStatus,
  type UserRole,
} from "@prisma/client";
import type { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { canViewTargetUser, DIRECT_CHILD_ROLE } from "@/server/rbac/hierarchy";
import {
  AccountStatusError,
  FinanceConflictError,
  FinanceForbiddenError,
  FinanceNotFoundError,
  FinanceValidationError,
} from "./errors";
import {
  getAuthorizedScopeUserIds,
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

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CashPerspectiveType = "CASH_RECEIVED" | "CASH_PAID";
export type ViewerCashPerspective = CashPerspectiveType | "OVERSIGHT";

export interface AuthorizedCounterparty {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  status: string;
  relationship: "PARENT" | "CHILD";
}

export interface CreateCashTransactionInput {
  perspectiveType: CashPerspectiveType;
  counterpartyUserId: string;
  amount: string | number;
  paymentMethod: CashPaymentMethod;
  externalRef?: string | null;
  transactionDate?: string | null;
  notes?: string | null;
  idempotencyKey: string;
  endpoint?: string;
}

export interface CashTransactionsFilterQuery {
  userId?: string;
  perspective?: CashPerspectiveType;
  paymentMethod?: CashPaymentMethod;
  status?: CashTransactionStatus;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

interface ParticipantUserDto {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
}

const VALID_PAYMENT_METHODS = new Set<CashPaymentMethod>([
  "CASH",
  "BANK_TRANSFER",
  "UPI",
  "OTHER",
]);

function resolveViewerPerspective(
  payerUserId: string,
  receiverUserId: string,
  viewerUserId: string
): ViewerCashPerspective {
  if (receiverUserId === viewerUserId) return "CASH_RECEIVED";
  if (payerUserId === viewerUserId) return "CASH_PAID";
  return "OVERSIGHT";
}

function normalizeOptionalString(value: string | null | undefined, maxLen: number, label: string) {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) {
    throw new FinanceValidationError(
      `${label} cannot exceed ${maxLen} characters.`,
      `${label} ${maxLen} अक्षरों से अधिक नहीं हो सकता।`
    );
  }
  return trimmed;
}

function parseTransactionDateInput(value: string | null | undefined): {
  date: Date;
  hashValue: string | null;
} {
  if (!value || !value.trim()) {
    return { date: new Date(), hashValue: null };
  }
  const parsed = new Date(value.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new FinanceValidationError(
      "Invalid transaction date format.",
      "ट्रांजैक्शन दिनांक सही नहीं है।"
    );
  }
  const minAllowed = new Date("2020-01-01T00:00:00.000Z");
  const maxAllowed = new Date(Date.now() + 5 * 60 * 1000);
  if (parsed < minAllowed || parsed > maxAllowed) {
    throw new FinanceValidationError(
      "Transaction date must be between 2020-01-01 and the current time.",
      "ट्रांजैक्शन दिनांक 2020-01-01 से वर्तमान समय के बीच होनी चाहिए।"
    );
  }
  return { date: parsed, hashValue: parsed.toISOString() };
}

function formatCashRecordDto(
  row: {
    id: string;
    transactionRef: string;
    financialTransactionId: string | null;
    parentUserId: string;
    childUserId: string;
    payerUserId: string;
    receiverUserId: string;
    amount: Prisma.Decimal;
    direction: CashDirection;
    paymentMethod: CashPaymentMethod;
    externalRef: string | null;
    transactionDate: Date;
    status: CashTransactionStatus;
    notes: string | null;
    createdAt: Date;
    parent: ParticipantUserDto;
    child: ParticipantUserDto;
    payer: ParticipantUserDto;
    receiver: ParticipantUserDto;
    creator: ParticipantUserDto;
  },
  perspectiveUserId: string
) {
  const viewerPerspective = resolveViewerPerspective(
    row.payerUserId,
    row.receiverUserId,
    perspectiveUserId
  );
  const counterpartyUser =
    viewerPerspective === "CASH_RECEIVED"
      ? row.payer
      : viewerPerspective === "CASH_PAID"
        ? row.receiver
        : row.child;

  return {
    id: row.id,
    financialTransactionId: row.financialTransactionId,
    transactionRef: row.transactionRef,
    direction: row.direction,
    viewerPerspective,
    perspectiveUserId,
    parentUser: row.parent,
    childUser: row.child,
    payerUser: row.payer,
    receiverUser: row.receiver,
    counterpartyUser,
    amount: formatMoney(row.amount, 4),
    paymentMethod: row.paymentMethod,
    externalRef: row.externalRef,
    transactionDate: row.transactionDate.toISOString(),
    status: row.status,
    isSelfReportedUnverified: row.status === "RECORDED",
    notes: row.notes,
    createdByUser: row.creator,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listAuthorizedCounterparties(
  actor: AuthenticatedActor
): Promise<AuthorizedCounterparty[]> {
  if (actor.role === "CLIENT") {
    if (!actor.parentId) return [];
    const parent = await prisma.user.findUnique({
      where: { id: actor.parentId },
      select: { id: true, username: true, fullName: true, role: true, status: true },
    });
    return parent ? [{ ...parent, relationship: "PARENT" }] : [];
  }

  const actorRow = await prisma.user.findUnique({
    where: { id: actor.userId },
    select: { parentId: true },
  });

  const expectedChildRole = DIRECT_CHILD_ROLE[actor.role];

  const [parent, children] = await Promise.all([
    actorRow?.parentId
      ? prisma.user.findUnique({
          where: { id: actorRow.parentId },
          select: { id: true, username: true, fullName: true, role: true, status: true },
        })
      : Promise.resolve(null),
    expectedChildRole
      ? prisma.user.findMany({
          where: { parentId: actor.userId, role: expectedChildRole },
          orderBy: [{ createdAt: "desc" }, { username: "asc" }],
          select: { id: true, username: true, fullName: true, role: true, status: true },
        })
      : Promise.resolve([]),
  ]);

  const list: AuthorizedCounterparty[] = [];
  if (parent) {
    list.push({ ...parent, relationship: "PARENT" });
  }
  for (const child of children) {
    list.push({ ...child, relationship: "CHILD" });
  }
  return list;
}

export async function createCashTransaction(
  actor: AuthenticatedActor,
  meta: RequestMeta,
  input: CreateCashTransactionInput
) {
  if (actor.role === "CLIENT") {
    throw new FinanceForbiddenError(
      "Client accounts have read-only access to cash records initiated with their Agent.",
      "क्लाइंट अकाउंट केवल अपने एजेंट के साथ हुई कैश एंट्री देख सकते हैं।",
      "CLIENT_CASH_WRITE_FORBIDDEN"
    );
  }

  if (input.perspectiveType !== "CASH_RECEIVED" && input.perspectiveType !== "CASH_PAID") {
    throw new FinanceValidationError(
      "Transaction perspective must be CASH_RECEIVED or CASH_PAID.",
      "ट्रांजैक्शन प्रकार CASH_RECEIVED या CASH_PAID होना चाहिए।"
    );
  }

  if (!VALID_PAYMENT_METHODS.has(input.paymentMethod)) {
    throw new FinanceValidationError(
      "Unsupported payment method.",
      "अमान्य भुगतान माध्यम।"
    );
  }

  const counterpartyUserId = input.counterpartyUserId.trim();
  if (!UUID_REGEX.test(counterpartyUserId)) {
    throw new FinanceValidationError(
      "Valid counterpartyUserId UUID is required.",
      "मान्य प्रतिपक्ष (parent या direct child) यूज़र आईडी आवश्यक है।"
    );
  }

  if (counterpartyUserId === actor.userId) {
    throw new FinanceForbiddenError(
      "Self cash transactions are prohibited.",
      "स्वयं के साथ कैश ट्रांजैक्शन करना वर्जित है।",
      "SELF_TRANSFER_FORBIDDEN"
    );
  }

  const idempotencyKey = input.idempotencyKey.trim();
  const endpoint = input.endpoint ?? "POST:/api/v1/cash/transactions";
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new FinanceValidationError(
      "Idempotency-Key header is required (1-128 characters).",
      "Idempotency-Key हेडर आवश्यक है (1-128 अक्षर)।"
    );
  }

  const amount = parsePositiveMoney(input.amount);
  const externalRef = normalizeOptionalString(input.externalRef, 120, "External reference");
  const notes = normalizeOptionalString(input.notes, 500, "Notes");
  const { date: transactionDate, hashValue: dateHashValue } = parseTransactionDateInput(
    input.transactionDate
  );

  const requestHash = hashRequestPayload({
    perspectiveType: input.perspectiveType,
    counterpartyUserId,
    amount: amount.toFixed(4),
    paymentMethod: input.paymentMethod,
    externalRef,
    transactionDate: dateHashValue,
    notes,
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
        "Idempotency-Key was already used with a different cash transaction payload.",
        "यह Idempotency-Key पहले से अलग कैश विवरण या राशि के साथ उपयोग की जा चुकी है।",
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
      const [actorUser, counterpartyUser] = await Promise.all([
        tx.user.findUnique({
          where: { id: actor.userId },
          select: {
            id: true,
            username: true,
            fullName: true,
            role: true,
            parentId: true,
            status: true,
          },
        }),
        tx.user.findUnique({
          where: { id: counterpartyUserId },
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
        throw new FinanceNotFoundError("Actor user not found.", "यूज़र नहीं मिला।");
      }

      if (!counterpartyUser || counterpartyUser.isArchived) {
        throw new FinanceNotFoundError(
          "Counterparty user not found.",
          "प्रतिपक्ष यूज़र नहीं मिला।",
          "USER_NOT_FOUND"
        );
      }

      const isDirectParent =
        actorUser.parentId !== null && actorUser.parentId === counterpartyUser.id;
      const expectedChildRole = DIRECT_CHILD_ROLE[actorUser.role];
      const isDirectChild =
        counterpartyUser.parentId === actorUser.id &&
        expectedChildRole !== null &&
        counterpartyUser.role === expectedChildRole;

      if (!isDirectParent && !isDirectChild) {
        throw new FinanceForbiddenError(
          "Cash transactions are strictly allowed only with your direct parent or direct child.",
          "कैश ट्रांजैक्शन केवल आपके सीधे parent या सीधे direct child के साथ ही मान्य हैं।",
          "NOT_DIRECT_PARENT_OR_CHILD"
        );
      }

      if (actorUser.status !== "ACTIVE") {
        throw new AccountStatusError(
          "Your account status must be ACTIVE to record cash transactions.",
          "कैश ट्रांजैक्शन दर्ज करने के लिए आपका अकाउंट ACTIVE होना आवश्यक है।"
        );
      }

      if (counterpartyUser.status !== "ACTIVE") {
        throw new AccountStatusError(
          `Counterparty account ${counterpartyUser.username} is ${counterpartyUser.status} and cannot record cash transactions.`,
          `प्रतिपक्ष अकाउंट ${counterpartyUser.username} (${counterpartyUser.status}) सक्रिय नहीं है।`
        );
      }

      const parentUser = isDirectParent ? counterpartyUser : actorUser;
      const childUser = isDirectParent ? actorUser : counterpartyUser;

      const payerUser =
        input.perspectiveType === "CASH_PAID" ? actorUser : counterpartyUser;
      const receiverUser =
        input.perspectiveType === "CASH_RECEIVED" ? actorUser : counterpartyUser;

      const direction: CashDirection =
        payerUser.id === childUser.id ? "CHILD_TO_PARENT" : "PARENT_TO_CHILD";

      // Lock accounts deterministically (serializes concurrent writes without changing Coins/Wallet)
      await lockAccountsForUsers(tx, [parentUser.id, childUser.id]);

      const cashNetRows = await tx.$queryRaw<
        Array<{ account_user_id: string; net_cash: Prisma.Decimal }>
      >(Prisma.sql`
        SELECT
          account_user_id,
          COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_cash
        FROM ledger_entries
        WHERE account_scope = 'USER'
          AND bucket = 'CASH'
          AND account_user_id IN (${Prisma.sql`${payerUser.id}::uuid`}, ${Prisma.sql`${receiverUser.id}::uuid`})
        GROUP BY account_user_id
      `);

      const cashBeforeMap = new Map<string, Decimal>([
        [payerUser.id, ZERO_DECIMAL],
        [receiverUser.id, ZERO_DECIMAL],
      ]);
      for (const row of cashNetRows) {
        cashBeforeMap.set(row.account_user_id, toMoneyDecimal(row.net_cash));
      }

      const payerCashAfter = (cashBeforeMap.get(payerUser.id) ?? ZERO_DECIMAL).minus(amount);
      const receiverCashAfter = (cashBeforeMap.get(receiverUser.id) ?? ZERO_DECIMAL).plus(
        amount
      );

      const cashTxId = randomUUID();
      const transactionRef = generateTransactionRef("CASH");
      const description =
        notes ??
        `Cash ${input.paymentMethod}: ${formatMoney(amount, 2)} Coins from @${payerUser.username} to @${receiverUser.username}`;

      const { transaction: financialTx } = await postBalancedLedgerTransaction(tx, {
        transactionRef,
        category: "CASH_SETTLEMENT",
        referenceType: "CASH_TRANSACTION",
        referenceId: cashTxId,
        description,
        idempotencyKey: `cash-ft:${idempotencyKey}:${actorUser.id}`,
        createdBy: actorUser.id,
        lines: [
          {
            accountScope: "USER",
            accountUserId: payerUser.id,
            counterpartyUserId: receiverUser.id,
            direction: "DEBIT",
            bucket: "CASH",
            amount,
            bucketBalanceAfter: payerCashAfter,
          },
          {
            accountScope: "USER",
            accountUserId: receiverUser.id,
            counterpartyUserId: payerUser.id,
            direction: "CREDIT",
            bucket: "CASH",
            amount,
            bucketBalanceAfter: receiverCashAfter,
          },
        ],
      });

      const cashTx = await tx.cashTransaction.create({
        data: {
          id: cashTxId,
          transactionRef,
          idempotencyKey: `cash-rec:${idempotencyKey}:${actorUser.id}`,
          financialTransactionId: financialTx.id,
          parentUserId: parentUser.id,
          childUserId: childUser.id,
          payerUserId: payerUser.id,
          receiverUserId: receiverUser.id,
          amount: amount.toFixed(4),
          direction,
          paymentMethod: input.paymentMethod,
          paymentMode: input.paymentMethod,
          externalRef,
          transactionDate,
          status: "RECORDED",
          notes,
          createdBy: actorUser.id,
        },
        include: {
          parent: { select: { id: true, username: true, fullName: true, role: true } },
          child: { select: { id: true, username: true, fullName: true, role: true } },
          payer: { select: { id: true, username: true, fullName: true, role: true } },
          receiver: { select: { id: true, username: true, fullName: true, role: true } },
          creator: { select: { id: true, username: true, fullName: true, role: true } },
        },
      });

      const cashNetDelta =
        direction === "CHILD_TO_PARENT" ? amount : amount.negated();

      await tx.parentChildBalance.upsert({
        where: {
          parentUserId_childUserId: {
            parentUserId: parentUser.id,
            childUserId: childUser.id,
          },
        },
        create: {
          parentUserId: parentUser.id,
          childUserId: childUser.id,
          cashNet: cashNetDelta.toFixed(4),
        },
        update: {
          cashNet: { increment: cashNetDelta.toFixed(4) },
        },
      });

      await recordAuditLog(tx, {
        actorUserId: actorUser.id,
        actorRole: actorUser.role,
        action: "CASH_TRANSACTION_RECORDED",
        targetType: "CASH_TRANSACTION",
        targetId: cashTx.id,
        afterState: {
          cashTransactionId: cashTx.id,
          financialTransactionId: financialTx.id,
          transactionRef: cashTx.transactionRef,
          direction,
          payerUserId: payerUser.id,
          payerUsername: payerUser.username,
          receiverUserId: receiverUser.id,
          receiverUsername: receiverUser.username,
          amount: formatMoney(amount, 4),
          paymentMethod: input.paymentMethod,
          externalRef,
          status: "RECORDED",
          recordedByPerspective: input.perspectiveType,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      const body = {
        cashTransaction: formatCashRecordDto(cashTx, actorUser.id),
      };

      await tx.idempotencyRecord.upsert({
        where: {
          actorUserId_endpoint_idempotencyKey: {
            actorUserId: actorUser.id,
            endpoint,
            idempotencyKey,
          },
        },
        create: {
          actorUserId: actorUser.id,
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

    return result;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new FinanceConflictError(
        "Duplicate cash transaction blocked by database idempotency constraint.",
        "डुप्लिकेट कैश ट्रांजैक्शन को डेटाबेस द्वारा ब्लॉक कर दिया गया है।",
        "DUPLICATE_CASH_TRANSACTION"
      );
    }
    throw err;
  }
}

async function resolveScopedCashWhere(
  actor: AuthenticatedActor,
  filter: CashTransactionsFilterQuery
): Promise<{
  where: Prisma.CashTransactionWhereInput;
  perspectiveUserId: string;
}> {
  const conditions: Prisma.CashTransactionWhereInput[] = [];
  let perspectiveUserId = actor.userId;

  if (filter.userId) {
    const targetId = filter.userId.trim();
    if (!UUID_REGEX.test(targetId)) {
      throw new FinanceValidationError("Invalid userId filter UUID.", "अमान्य यूज़र आईडी फ़िल्टर।");
    }
    const allowed = await canViewTargetUser(actor, targetId);
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized cash records access is denied.",
        "अन्य branch या अनधिकृत कैश रिकॉर्ड देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
    perspectiveUserId = targetId;
    conditions.push({
      OR: [{ payerUserId: targetId }, { receiverUserId: targetId }],
    });
  } else {
    const authorizedIds = await getAuthorizedScopeUserIds(actor);
    if (authorizedIds !== null) {
      conditions.push({
        OR: [
          { payerUserId: { in: authorizedIds } },
          { receiverUserId: { in: authorizedIds } },
        ],
      });
    }
  }

  if (filter.perspective === "CASH_RECEIVED") {
    conditions.push({ receiverUserId: perspectiveUserId });
  } else if (filter.perspective === "CASH_PAID") {
    conditions.push({ payerUserId: perspectiveUserId });
  }

  if (filter.paymentMethod) {
    conditions.push({ paymentMethod: filter.paymentMethod });
  }

  if (filter.status) {
    conditions.push({ status: filter.status });
  }

  if (filter.from || filter.to) {
    const txDateFilter: Prisma.DateTimeFilter = {};
    if (filter.from) {
      const fromDate = new Date(filter.from);
      if (Number.isNaN(fromDate.getTime())) {
        throw new FinanceValidationError("Invalid from date filter.", "प्रारंभिक दिनांक मान्य नहीं है।");
      }
      txDateFilter.gte = fromDate;
    }
    if (filter.to) {
      const toDate = new Date(filter.to);
      if (Number.isNaN(toDate.getTime())) {
        throw new FinanceValidationError("Invalid to date filter.", "अंतिम दिनांक मान्य नहीं है।");
      }
      txDateFilter.lte = toDate;
    }
    conditions.push({ transactionDate: txDateFilter });
  }

  if (filter.search?.trim()) {
    const q = filter.search.trim();
    conditions.push({
      OR: [
        { transactionRef: { contains: q, mode: "insensitive" } },
        { externalRef: { contains: q, mode: "insensitive" } },
        { notes: { contains: q, mode: "insensitive" } },
        { payer: { username: { contains: q, mode: "insensitive" } } },
        { payer: { fullName: { contains: q, mode: "insensitive" } } },
        { receiver: { username: { contains: q, mode: "insensitive" } } },
        { receiver: { fullName: { contains: q, mode: "insensitive" } } },
      ],
    });
  }

  return {
    where: conditions.length > 0 ? { AND: conditions } : {},
    perspectiveUserId,
  };
}

export async function listCashTransactionsForActor(
  actor: AuthenticatedActor,
  filter: CashTransactionsFilterQuery
) {
  const page = Math.max(1, filter.page ?? 1);
  const limit = Math.min(100, Math.max(1, filter.limit ?? 20));
  const skip = (page - 1) * limit;

  const { where, perspectiveUserId } = await resolveScopedCashWhere(actor, filter);

  const [total, rows] = await Promise.all([
    prisma.cashTransaction.count({ where }),
    prisma.cashTransaction.findMany({
      where,
      orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: limit,
      include: {
        parent: { select: { id: true, username: true, fullName: true, role: true } },
        child: { select: { id: true, username: true, fullName: true, role: true } },
        payer: { select: { id: true, username: true, fullName: true, role: true } },
        receiver: { select: { id: true, username: true, fullName: true, role: true } },
        creator: { select: { id: true, username: true, fullName: true, role: true } },
      },
    }),
  ]);

  return {
    transactions: rows.map((row) => formatCashRecordDto(row, perspectiveUserId)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    perspectiveUserId,
  };
}

export async function getCashTransactionDetailForActor(
  actor: AuthenticatedActor,
  idOrRef: string
) {
  const trimmed = idOrRef.trim();
  const isUuid = UUID_REGEX.test(trimmed);

  const cashTx = await prisma.cashTransaction.findFirst({
    where: isUuid
      ? { OR: [{ id: trimmed }, { financialTransactionId: trimmed }] }
      : { transactionRef: trimmed },
    include: {
      parent: { select: { id: true, username: true, fullName: true, role: true } },
      child: { select: { id: true, username: true, fullName: true, role: true } },
      payer: { select: { id: true, username: true, fullName: true, role: true } },
      receiver: { select: { id: true, username: true, fullName: true, role: true } },
      creator: { select: { id: true, username: true, fullName: true, role: true } },
      financialTransaction: {
        include: {
          reversesTransaction: {
            select: { id: true, transactionRef: true, category: true, status: true },
          },
          reversedByTransaction: {
            select: {
              id: true,
              transactionRef: true,
              category: true,
              status: true,
              createdAt: true,
            },
          },
          ledgerEntries: {
            orderBy: { id: "asc" },
            include: {
              accountUser: { select: { id: true, username: true, fullName: true, role: true } },
              counterpartyUser: {
                select: { id: true, username: true, fullName: true, role: true },
              },
            },
          },
        },
      },
    },
  });

  if (!cashTx) {
    throw new FinanceNotFoundError(
      "Cash transaction not found.",
      "कैश ट्रांजैक्शन नहीं मिला।",
      "CASH_TRANSACTION_NOT_FOUND"
    );
  }

  const authorizedIds = await getAuthorizedScopeUserIds(actor);
  const authorizedSet = authorizedIds ? new Set(authorizedIds) : null;

  if (authorizedSet !== null) {
    const canSee =
      authorizedSet.has(cashTx.payerUserId) || authorizedSet.has(cashTx.receiverUserId);
    if (!canSee) {
      throw new FinanceForbiddenError(
        "Cross-branch or unauthorized cash transaction access is denied.",
        "अन्य branch या अनधिकृत कैश ट्रांजैक्शन देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
  }

  const auditLogs = await prisma.auditLog.findMany({
    where: {
      OR: [
        { targetId: cashTx.id },
        ...(cashTx.financialTransactionId
          ? [{ targetId: cashTx.financialTransactionId }]
          : []),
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
      afterState: true,
      createdAt: true,
    },
  });

  const dto = formatCashRecordDto(cashTx, actor.userId);
  const ft = cashTx.financialTransaction;

  return {
    cashTransaction: {
      ...dto,
      financialTransaction: ft
        ? {
            id: ft.id,
            transactionRef: ft.transactionRef,
            status: ft.status,
            totalDebit: formatMoney(ft.totalDebit, 4),
            totalCredit: formatMoney(ft.totalCredit, 4),
            reversesTransaction: ft.reversesTransaction,
            reversedByTransaction: ft.reversedByTransaction
              ? {
                  ...ft.reversedByTransaction,
                  createdAt: ft.reversedByTransaction.createdAt.toISOString(),
                }
              : null,
            ledgerEntries: ft.ledgerEntries.map((entry) => {
              const canViewBalance =
                authorizedSet === null ||
                (entry.accountScope === "USER" &&
                  entry.accountUserId !== null &&
                  authorizedSet.has(entry.accountUserId));
              return {
                id: entry.id.toString(),
                entryGroupId: entry.entryGroupId,
                accountUser: entry.accountUser,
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
          }
        : null,
      auditLogs: auditLogs.map((log) => ({
        id: log.id,
        action: log.action,
        actorRole: log.actorRole,
        targetType: log.targetType,
        targetId: log.targetId,
        createdAt: log.createdAt.toISOString(),
      })),
    },
  };
}

export async function getCashSummaryForActor(
  actor: AuthenticatedActor,
  filter?: { userId?: string; from?: string; to?: string }
) {
  const { where: scopedWhere, perspectiveUserId } = await resolveScopedCashWhere(actor, {
    userId: filter?.userId,
    from: filter?.from,
    to: filter?.to,
  });

  const activeWhere: Prisma.CashTransactionWhereInput = {
    AND: [scopedWhere, { status: { not: "REVERSED" } }],
  };

  const [receivedAgg, paidAgg, totalCount, recordedCount, reversedCount] = await Promise.all([
    prisma.cashTransaction.aggregate({
      where: { AND: [activeWhere, { receiverUserId: perspectiveUserId }] },
      _sum: { amount: true },
      _count: true,
    }),
    prisma.cashTransaction.aggregate({
      where: { AND: [activeWhere, { payerUserId: perspectiveUserId }] },
      _sum: { amount: true },
      _count: true,
    }),
    prisma.cashTransaction.count({ where: scopedWhere }),
    prisma.cashTransaction.count({ where: { AND: [scopedWhere, { status: "RECORDED" }] } }),
    prisma.cashTransaction.count({ where: { AND: [scopedWhere, { status: "REVERSED" }] } }),
  ]);

  const grossReceived = toMoneyDecimal(receivedAgg._sum.amount);
  const grossPaid = toMoneyDecimal(paidAgg._sum.amount);
  const netMovement = grossReceived.minus(grossPaid);

  const pcbRows = await prisma.parentChildBalance.findMany({
    where: {
      OR: [
        { parentUserId: perspectiveUserId },
        { childUserId: perspectiveUserId },
      ],
    },
    include: {
      parent: { select: { id: true, username: true, fullName: true, role: true } },
      child: { select: { id: true, username: true, fullName: true, role: true } },
    },
  });

  const pairBalances = pcbRows
    .map((row) => {
      const cashNet = toMoneyDecimal(row.cashNet);
      const isParentPerspective = row.parentUserId === perspectiveUserId;
      const counterparty = isParentPerspective ? row.child : row.parent;
      // From parent perspective: +cashNet means net cash received from child;
      // From child perspective: negate so + means net cash received from parent.
      const viewerPairNet = isParentPerspective ? cashNet : cashNet.negated();
      return {
        parentUser: row.parent,
        childUser: row.child,
        counterpartyUser: counterparty,
        relationship: isParentPerspective ? ("CHILD" as const) : ("PARENT" as const),
        parentChildCashNet: formatMoney(cashNet, 4),
        viewerNetMovement: formatMoney(viewerPairNet, 4),
        updatedAt: row.updatedAt.toISOString(),
      };
    })
    .filter((item) => toMoneyDecimal(item.parentChildCashNet).abs().gt(0));

  return {
    perspectiveUserId,
    grossCashReceived: formatMoney(grossReceived, 4),
    receivedCount: receivedAgg._count,
    grossCashPaid: formatMoney(grossPaid, 4),
    paidCount: paidAgg._count,
    netCashMovement: formatMoney(netMovement, 4),
    totalTransactions: totalCount,
    statusBreakdown: {
      recordedCount,
      reversedCount,
    },
    statusModel: {
      confirmationWorkflowApproved: false,
      defaultStatus: "RECORDED" as const,
      disclosure:
        "Cash entries are self-reported recorded entries; two-party verification and automatic Coin/P&L settlement remain pending Q7 confirmation.",
    },
    pairBalances,
  };
}

function getIstDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export async function getCashReportsForActor(
  actor: AuthenticatedActor,
  filter: CashTransactionsFilterQuery
) {
  const { where, perspectiveUserId } = await resolveScopedCashWhere(actor, filter);

  const authorizedIds = await getAuthorizedScopeUserIds(actor);

  const [summary, rows, pcbRows] = await Promise.all([
    getCashSummaryForActor(actor, {
      userId: filter.userId,
      from: filter.from,
      to: filter.to,
    }),
    prisma.cashTransaction.findMany({
      where,
      orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
      take: 1000,
      include: {
        parent: { select: { id: true, username: true, fullName: true, role: true } },
        child: { select: { id: true, username: true, fullName: true, role: true } },
        payer: { select: { id: true, username: true, fullName: true, role: true } },
        receiver: { select: { id: true, username: true, fullName: true, role: true } },
        creator: { select: { id: true, username: true, fullName: true, role: true } },
      },
    }),
    prisma.parentChildBalance.findMany({
      where:
        authorizedIds !== null
          ? {
              OR: [
                { parentUserId: { in: authorizedIds } },
                { childUserId: { in: authorizedIds } },
              ],
            }
          : undefined,
      select: { parentUserId: true, childUserId: true, cashNet: true },
    }),
  ]);

  const pcbMap = new Map<string, string>();
  for (const pcb of pcbRows) {
    pcbMap.set(`${pcb.parentUserId}:${pcb.childUserId}`, formatMoney(pcb.cashNet, 4));
  }

  const methodAgg = new Map<
    CashPaymentMethod,
    { received: Decimal; paid: Decimal; grossVolume: Decimal; count: number }
  >();
  const userAgg = new Map<
    string,
    { user: ParticipantUserDto; received: Decimal; paid: Decimal; count: number }
  >();
  const pairAgg = new Map<
    string,
    {
      parentUser: ParticipantUserDto;
      childUser: ParticipantUserDto;
      childToParent: Decimal;
      parentToChild: Decimal;
      count: number;
    }
  >();
  const dateAgg = new Map<
    string,
    { received: Decimal; paid: Decimal; grossVolume: Decimal; count: number }
  >();
  const statusAgg = new Map<CashTransactionStatus, { totalAmount: Decimal; count: number }>();

  const receivedRows = [];
  const paidRows = [];

  for (const row of rows) {
    const amt = toMoneyDecimal(row.amount);
    const dto = formatCashRecordDto(row, perspectiveUserId);
    const isActive = row.status !== "REVERSED";

    const stBucket = statusAgg.get(row.status) ?? { totalAmount: ZERO_DECIMAL, count: 0 };
    stBucket.totalAmount = stBucket.totalAmount.plus(amt);
    stBucket.count += 1;
    statusAgg.set(row.status, stBucket);

    if (!isActive) continue;

    if (dto.viewerPerspective === "CASH_RECEIVED" && receivedRows.length < 50) {
      receivedRows.push(dto);
    } else if (dto.viewerPerspective === "CASH_PAID" && paidRows.length < 50) {
      paidRows.push(dto);
    }

    // Method-wise
    const mBucket = methodAgg.get(row.paymentMethod) ?? {
      received: ZERO_DECIMAL,
      paid: ZERO_DECIMAL,
      grossVolume: ZERO_DECIMAL,
      count: 0,
    };
    if (row.receiverUserId === perspectiveUserId) {
      mBucket.received = mBucket.received.plus(amt);
    }
    if (row.payerUserId === perspectiveUserId) {
      mBucket.paid = mBucket.paid.plus(amt);
    }
    mBucket.grossVolume = mBucket.grossVolume.plus(amt);
    mBucket.count += 1;
    methodAgg.set(row.paymentMethod, mBucket);

    // User-wise (both participants counted cleanly per role)
    const payerEntry = userAgg.get(row.payerUserId) ?? {
      user: row.payer,
      received: ZERO_DECIMAL,
      paid: ZERO_DECIMAL,
      count: 0,
    };
    payerEntry.paid = payerEntry.paid.plus(amt);
    payerEntry.count += 1;
    userAgg.set(row.payerUserId, payerEntry);

    const receiverEntry = userAgg.get(row.receiverUserId) ?? {
      user: row.receiver,
      received: ZERO_DECIMAL,
      paid: ZERO_DECIMAL,
      count: 0,
    };
    receiverEntry.received = receiverEntry.received.plus(amt);
    receiverEntry.count += 1;
    userAgg.set(row.receiverUserId, receiverEntry);

    // Pairwise (Parent <-> Direct Child)
    const pairKey = `${row.parentUserId}:${row.childUserId}`;
    const pEntry = pairAgg.get(pairKey) ?? {
      parentUser: row.parent,
      childUser: row.child,
      childToParent: ZERO_DECIMAL,
      parentToChild: ZERO_DECIMAL,
      count: 0,
    };
    if (row.direction === "CHILD_TO_PARENT") {
      pEntry.childToParent = pEntry.childToParent.plus(amt);
    } else {
      pEntry.parentToChild = pEntry.parentToChild.plus(amt);
    }
    pEntry.count += 1;
    pairAgg.set(pairKey, pEntry);

    // Date-wise (Asia/Kolkata)
    const dateKey = getIstDateKey(row.transactionDate);
    const dEntry = dateAgg.get(dateKey) ?? {
      received: ZERO_DECIMAL,
      paid: ZERO_DECIMAL,
      grossVolume: ZERO_DECIMAL,
      count: 0,
    };
    if (row.receiverUserId === perspectiveUserId) {
      dEntry.received = dEntry.received.plus(amt);
    }
    if (row.payerUserId === perspectiveUserId) {
      dEntry.paid = dEntry.paid.plus(amt);
    }
    dEntry.grossVolume = dEntry.grossVolume.plus(amt);
    dEntry.count += 1;
    dateAgg.set(dateKey, dEntry);
  }

  return {
    summary,
    receivedReport: {
      totalAmount: summary.grossCashReceived,
      count: summary.receivedCount,
      items: receivedRows,
    },
    paidReport: {
      totalAmount: summary.grossCashPaid,
      count: summary.paidCount,
      items: paidRows,
    },
    byMethod: Array.from(methodAgg.entries()).map(([paymentMethod, data]) => ({
      paymentMethod,
      receivedAmount: formatMoney(data.received, 4),
      paidAmount: formatMoney(data.paid, 4),
      netMovement: formatMoney(data.received.minus(data.paid), 4),
      grossVolume: formatMoney(data.grossVolume, 4),
      txCount: data.count,
    })),
    byUser: Array.from(userAgg.values()).map((entry) => ({
      user: entry.user,
      receivedAmount: formatMoney(entry.received, 4),
      paidAmount: formatMoney(entry.paid, 4),
      netMovement: formatMoney(entry.received.minus(entry.paid), 4),
      txCount: entry.count,
    })),
    byPair: Array.from(pairAgg.entries()).map(([key, entry]) => {
      const netFromParentView = entry.childToParent.minus(entry.parentToChild);
      return {
        parentUser: entry.parentUser,
        childUser: entry.childUser,
        childToParentTotal: formatMoney(entry.childToParent, 4),
        parentToChildTotal: formatMoney(entry.parentToChild, 4),
        netCashFromParentView: formatMoney(netFromParentView, 4),
        pcbCashNet: pcbMap.get(key) ?? "0.0000",
        txCount: entry.count,
      };
    }),
    byDate: Array.from(dateAgg.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, entry]) => ({
        date,
        receivedAmount: formatMoney(entry.received, 4),
        paidAmount: formatMoney(entry.paid, 4),
        netMovement: formatMoney(entry.received.minus(entry.paid), 4),
        grossVolume: formatMoney(entry.grossVolume, 4),
        txCount: entry.count,
      })),
    byStatus: Array.from(statusAgg.entries()).map(([status, entry]) => ({
      status,
      totalAmount: formatMoney(entry.totalAmount, 4),
      txCount: entry.count,
    })),
  };
}
