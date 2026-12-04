import {
  Prisma,
  type LedgerBucket,
  type LedgerCategory,
} from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedActor } from "@/server/auth/session";
import { canViewTargetUser } from "@/server/rbac/hierarchy";
import {
  listBetsForActor,
  queryPlSettlementReportForActor,
} from "./bet-pl-settlement.service";
import { listCashTransactionsForActor } from "./cash-transaction.service";
import { listCoinAllocationsForActor } from "./coin-allocation.service";
import { queryCommissionStatementsForActor } from "./commission.service";
import {
  FinanceForbiddenError,
  FinanceValidationError,
} from "./errors";
import { queryLedgerEntriesForActor } from "./ledger.service";
import { ZERO_DECIMAL, formatMoney, toMoneyDecimal } from "./money";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resolveScopeIds(
  actor: AuthenticatedActor,
  requestedUserId?: string
): Promise<string[] | null> {
  if (requestedUserId) {
    if (!UUID_REGEX.test(requestedUserId)) {
      throw new FinanceValidationError("Valid userId UUID is required.", "मान्य यूज़र आईडी आवश्यक है।");
    }
    const allowed =
      requestedUserId === actor.userId || (await canViewTargetUser(actor, requestedUserId));
    if (!allowed) {
      throw new FinanceForbiddenError(
        "Cross-branch report access is denied.",
        "अन्य ब्रांच की रिपोर्ट देखना मना है।",
        "BRANCH_FORBIDDEN"
      );
    }
    return [requestedUserId];
  }

  if (actor.role === "MASTER_ADMIN") {
    return null;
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

function parseDateBounds(from?: string, to?: string): Prisma.DateTimeFilter {
  const filter: Prisma.DateTimeFilter = {};
  if (from) {
    const d = new Date(from);
    if (!Number.isNaN(d.getTime())) filter.gte = d;
  }
  if (to) {
    const d = new Date(to);
    if (!Number.isNaN(d.getTime())) filter.lte = d;
  }
  return filter;
}

export async function queryParentChildStatementForActor(
  actor: AuthenticatedActor,
  query: { userId?: string; page?: number; limit?: number } = {}
) {
  if (actor.role === "PLAYER") {
    throw new FinanceForbiddenError(
      "Players cannot access parent-child hierarchy financial statements.",
      "खिलाड़ी पदानुक्रम वित्तीय विवरण नहीं देख सकते।",
      "BRANCH_FORBIDDEN"
    );
  }

  const page = Math.max(1, Number(query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25)));
  const skip = (page - 1) * limit;

  const scopeIds = await resolveScopeIds(actor, query.userId);
  const where: Prisma.ParentChildBalanceWhereInput = scopeIds
    ? {
        OR: [
          { parentUserId: { in: scopeIds } },
          { childUserId: { in: scopeIds } },
        ],
      }
    : {};

  // Ensure non-MASTER_ADMIN actors only see pairs where BOTH parent and child are in their branch (or actor is parent/child)
  const branchWhere: Prisma.ParentChildBalanceWhereInput =
    actor.role === "MASTER_ADMIN"
      ? where
      : {
          AND: [
            where,
            {
              OR: [
                { parentUserId: actor.userId },
                {
                  AND: [
                    { parentUserId: { in: scopeIds ?? [] } },
                    { childUserId: { in: scopeIds ?? [] } },
                  ],
                },
              ],
            },
          ],
        };

  const [total, rows] = await Promise.all([
    prisma.parentChildBalance.count({ where: branchWhere }),
    prisma.parentChildBalance.findMany({
      where: branchWhere,
      orderBy: [{ updatedAt: "desc" }],
      skip,
      take: limit,
      include: {
        parent: { select: { id: true, username: true, fullName: true, role: true } },
        child: { select: { id: true, username: true, fullName: true, role: true } },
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
    items: rows.map((r) => {
      const coinNet = toMoneyDecimal(r.coinNet);
      const plNet = toMoneyDecimal(r.plNet);
      const matchCommNet = toMoneyDecimal(r.matchCommNet);
      const sessionCommNet = toMoneyDecimal(r.sessionCommNet);
      const casinoCommNet = toMoneyDecimal(r.casinoCommNet);
      const cashNet = toMoneyDecimal(r.cashNet);
      return {
        parent: r.parent,
        child: r.child,
        coinNet: formatMoney(coinNet, 4),
        plNet: formatMoney(plNet, 4),
        matchCommNet: formatMoney(matchCommNet, 4),
        sessionCommNet: formatMoney(sessionCommNet, 4),
        casinoCommNet: formatMoney(casinoCommNet, 4),
        cashNet: formatMoney(cashNet, 4),
        updatedAt: r.updatedAt.toISOString(),
      };
    }),
  };
}

export async function queryReversalReportForActor(
  actor: AuthenticatedActor,
  query: { userId?: string; from?: string; to?: string; page?: number; limit?: number } = {}
) {
  const page = Math.max(1, Number(query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25)));
  const skip = (page - 1) * limit;

  const scopeIds = await resolveScopeIds(actor, query.userId);
  const createdAt = parseDateBounds(query.from, query.to);

  const where: Prisma.FinancialTransactionWhereInput = {
    category: "REVERSAL",
    ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
    ...(scopeIds
      ? {
          ledgerEntries: {
            some: {
              accountScope: "USER",
              accountUserId: { in: scopeIds },
            },
          },
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.financialTransaction.count({ where }),
    prisma.financialTransaction.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: limit,
      include: {
        creator: { select: { id: true, username: true, fullName: true, role: true } },
        reversesTransaction: {
          select: {
            id: true,
            transactionRef: true,
            category: true,
            referenceType: true,
            createdAt: true,
          },
        },
        ledgerEntries: {
          take: 4,
          select: {
            bucket: true,
            direction: true,
            amount: true,
            accountUser: { select: { username: true } },
          },
        },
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
    items: rows.map((r) => ({
      id: r.id,
      transactionRef: r.transactionRef,
      amount: formatMoney(toMoneyDecimal(r.totalDebit), 4),
      description: r.description ?? "",
      createdAt: r.createdAt.toISOString(),
      actor: r.creator,
      originalTransaction: r.reversesTransaction
        ? {
            id: r.reversesTransaction.id,
            transactionRef: r.reversesTransaction.transactionRef,
            category: r.reversesTransaction.category,
            referenceType: r.reversesTransaction.referenceType,
            createdAt: r.reversesTransaction.createdAt.toISOString(),
          }
        : null,
      buckets: Array.from(new Set(r.ledgerEntries.map((e) => e.bucket))),
    })),
  };
}

export async function queryPeriodSummaryReportForActor(
  actor: AuthenticatedActor,
  query: {
    granularity?: "DAY" | "WEEK" | "MONTH";
    userId?: string;
    from?: string;
    to?: string;
  } = {}
) {
  const granularity =
    query.granularity === "WEEK" || query.granularity === "MONTH"
      ? query.granularity
      : "DAY";
  const truncUnit = granularity === "WEEK" ? "week" : granularity === "MONTH" ? "month" : "day";

  const scopeIds = await resolveScopeIds(actor, query.userId);
  const dateFilter = parseDateBounds(query.from, query.to);

  const conditions: Prisma.Sql[] = [Prisma.sql`account_scope = 'USER'`];
  if (scopeIds) {
    conditions.push(
      Prisma.sql`account_user_id IN (${Prisma.join(scopeIds.map((id) => Prisma.sql`${id}::uuid`))})`
    );
  }
  if (dateFilter.gte) {
    conditions.push(Prisma.sql`created_at >= ${dateFilter.gte}`);
  }
  if (dateFilter.lte) {
    conditions.push(Prisma.sql`created_at <= ${dateFilter.lte}`);
  }

  const whereClause = Prisma.join(conditions, " AND ");
  const rows = await prisma.$queryRaw<
    Array<{
      period_start: Date;
      bucket: string;
      credits: Prisma.Decimal;
      debits: Prisma.Decimal;
      entry_count: bigint;
    }>
  >(Prisma.sql`
    SELECT
      DATE_TRUNC(${truncUnit}, created_at AT TIME ZONE 'Asia/Kolkata') AS period_start,
      bucket::text AS bucket,
      COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) AS credits,
      COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) AS debits,
      COUNT(*) AS entry_count
    FROM ledger_entries
    WHERE ${whereClause}
    GROUP BY period_start, bucket
    ORDER BY period_start DESC, bucket ASC
    LIMIT 300
  `);

  const byPeriod = new Map<
    string,
    {
      period: string;
      entryCount: number;
      coinsNet: Decimal;
      walletNet: Decimal;
      plShareNet: Decimal;
      matchCommNet: Decimal;
      sessionCommNet: Decimal;
      casinoCommNet: Decimal;
      cashNet: Decimal;
    }
  >();

  for (const row of rows) {
    const periodKey = row.period_start.toISOString().slice(0, 10);
    if (!byPeriod.has(periodKey)) {
      byPeriod.set(periodKey, {
        period: periodKey,
        entryCount: 0,
        coinsNet: ZERO_DECIMAL,
        walletNet: ZERO_DECIMAL,
        plShareNet: ZERO_DECIMAL,
        matchCommNet: ZERO_DECIMAL,
        sessionCommNet: ZERO_DECIMAL,
        casinoCommNet: ZERO_DECIMAL,
        cashNet: ZERO_DECIMAL,
      });
    }
    const item = byPeriod.get(periodKey)!;
    item.entryCount += Number(row.entry_count);
    const net = toMoneyDecimal(row.credits).minus(toMoneyDecimal(row.debits));
    if (row.bucket === "COINS") item.coinsNet = item.coinsNet.plus(net);
    else if (row.bucket === "WALLET") item.walletNet = item.walletNet.plus(net);
    else if (row.bucket === "PL_SHARE") item.plShareNet = item.plShareNet.plus(net);
    else if (row.bucket === "MATCH_COMM") item.matchCommNet = item.matchCommNet.plus(net);
    else if (row.bucket === "SESSION_COMM") item.sessionCommNet = item.sessionCommNet.plus(net);
    else if (row.bucket === "CASINO_COMM") item.casinoCommNet = item.casinoCommNet.plus(net);
    else if (row.bucket === "CASH") item.cashNet = item.cashNet.plus(net);
  }

  return {
    granularity,
    items: Array.from(byPeriod.values()).map((p) => ({
      period: p.period,
      entryCount: p.entryCount,
      coinsNet: formatMoney(p.coinsNet, 4),
      walletNet: formatMoney(p.walletNet, 4),
      plShareNet: formatMoney(p.plShareNet, 4),
      matchCommNet: formatMoney(p.matchCommNet, 4),
      sessionCommNet: formatMoney(p.sessionCommNet, 4),
      casinoCommNet: formatMoney(p.casinoCommNet, 4),
      cashNet: formatMoney(p.cashNet, 4),
    })),
  };
}

export async function queryCompleteFinancialActivityForActor(
  actor: AuthenticatedActor,
  query: {
    userId?: string;
    bucket?: LedgerBucket;
    category?: LedgerCategory;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {}
) {
  const page = Math.max(1, Number(query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25)));
  const skip = (page - 1) * limit;

  const scopeIds = await resolveScopeIds(actor, query.userId);
  const createdAt = parseDateBounds(query.from, query.to);

  const where: Prisma.FinancialTransactionWhereInput = {
    ...(query.category ? { category: query.category } : {}),
    ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
    ...(scopeIds || query.bucket
      ? {
          ledgerEntries: {
            some: {
              ...(scopeIds
                ? { accountScope: "USER", accountUserId: { in: scopeIds } }
                : {}),
              ...(query.bucket ? { bucket: query.bucket } : {}),
            },
          },
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.financialTransaction.count({ where }),
    prisma.financialTransaction.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: limit,
      include: {
        creator: { select: { id: true, username: true, fullName: true, role: true } },
        ledgerEntries: {
          take: 6,
          select: {
            bucket: true,
            direction: true,
            amount: true,
            accountUser: { select: { username: true } },
          },
        },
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
    items: rows.map((r) => ({
      id: r.id,
      transactionRef: r.transactionRef,
      category: r.category,
      status: r.status,
      totalDebit: formatMoney(toMoneyDecimal(r.totalDebit), 4),
      totalCredit: formatMoney(toMoneyDecimal(r.totalCredit), 4),
      referenceType: r.referenceType,
      description: r.description ?? "",
      creator: r.creator,
      buckets: Array.from(new Set(r.ledgerEntries.map((e) => e.bucket))),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatReportCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}`;
}

export type ExportableReportType =
  | "parent-child"
  | "reversals"
  | "summary"
  | "activity"
  | "bets"
  | "commissions"
  | "pl"
  | "ledger"
  | "coins"
  | "cash";

async function collectPaginatedRows<T>(
  fetchPage: (page: number) => Promise<{ rows: T[]; totalPages?: number }>
): Promise<T[]> {
  const all: T[] = [];
  const maxPages = 50;
  for (let page = 1; page <= maxPages; page++) {
    const res = await fetchPage(page);
    all.push(...res.rows);
    if (!res.totalPages || page >= res.totalPages || res.rows.length < 100) {
      break;
    }
  }
  return all;
}

export async function exportFinancialReportCsvForActor(
  actor: AuthenticatedActor,
  reportType: ExportableReportType,
  params: {
    userId?: string;
    from?: string;
    to?: string;
    granularity?: "DAY" | "WEEK" | "MONTH";
    commissionType?: "MATCH" | "SESSION" | "CASINO";
  } = {}
): Promise<{ filename: string; csv: string }> {
  const dateTag = new Date().toISOString().slice(0, 10);

  if (reportType === "parent-child") {
    const items = await collectPaginatedRows(async (page) => {
      const res = await queryParentChildStatementForActor(actor, { userId: params.userId, page, limit: 100 });
      return { rows: res.items, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-parent-child-${dateTag}.csv`,
      csv: formatReportCsv(
        ["माता-पिता", "चाइल्ड", "कॉइन नेट", "P&L नेट", "मैच कमीशन नेट", "सेशन कमीशन नेट", "कैसीनो कमीशन नेट", "कैश नेट", "अपडेट समय"],
        items.map((i) => [
          i.parent.username,
          i.child.username,
          i.coinNet,
          i.plNet,
          i.matchCommNet,
          i.sessionCommNet,
          i.casinoCommNet,
          i.cashNet,
          i.updatedAt,
        ])
      ),
    };
  }

  if (reportType === "reversals") {
    const items = await collectPaginatedRows(async (page) => {
      const res = await queryReversalReportForActor(actor, {
        userId: params.userId,
        from: params.from,
        to: params.to,
        page,
        limit: 100,
      });
      return { rows: res.items, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-reversals-${dateTag}.csv`,
      csv: formatReportCsv(
        ["रिवर्सल Ref", "मूल Ref", "मूल श्रेणी", "राशि (Coins)", "कारण", "कर्ता", "दिनांक"],
        items.map((i) => [
          i.transactionRef,
          i.originalTransaction?.transactionRef ?? "",
          i.originalTransaction?.category ?? "",
          i.amount,
          i.description,
          i.actor?.username ?? "",
          i.createdAt,
        ])
      ),
    };
  }

  if (reportType === "summary") {
    const res = await queryPeriodSummaryReportForActor(actor, {
      granularity: params.granularity,
      userId: params.userId,
      from: params.from,
      to: params.to,
    });
    return {
      filename: `odfun-summary-${dateTag}.csv`,
      csv: formatReportCsv(
        ["अवधि", "प्रविष्टियाँ", "कॉइन्स नेट", "वॉलेट नेट", "P&L नेट", "मैच कमीशन", "सेशन कमीशन", "कैसीनो कमीशन", "कैश नेट"],
        res.items.map((i) => [
          i.period,
          i.entryCount,
          i.coinsNet,
          i.walletNet,
          i.plShareNet,
          i.matchCommNet,
          i.sessionCommNet,
          i.casinoCommNet,
          i.cashNet,
        ])
      ),
    };
  }

  if (reportType === "activity") {
    const items = await collectPaginatedRows(async (page) => {
      const res = await queryCompleteFinancialActivityForActor(actor, {
        userId: params.userId,
        from: params.from,
        to: params.to,
        page,
        limit: 100,
      });
      return { rows: res.items, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-activity-${dateTag}.csv`,
      csv: formatReportCsv(
        ["ट्रांजैक्शन Ref", "श्रेणी", "स्थिति", "कुल राशि (Coins)", "बकेट", "विवरण", "कर्ता", "दिनांक"],
        items.map((i) => [
          i.transactionRef,
          i.category,
          i.status,
          i.totalDebit,
          i.buckets.join("|"),
          i.description,
          i.creator?.username ?? "",
          i.createdAt,
        ])
      ),
    };
  }

  if (reportType === "bets") {
    const bets = await collectPaginatedRows(async (page) => {
      const res = await listBetsForActor(actor, {
        playerId: params.userId,
        from: params.from,
        to: params.to,
        page,
        limit: 100,
      });
      return { rows: res.bets, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-bets-${dateTag}.csv`,
      csv: formatReportCsv(
        ["बेट Ref", "खिलाड़ी", "मार्केट", "प्रकार", "चयन", "साइड", "दांव", "स्थिति", "शुद्ध P&L", "समय"],
        bets.map((b) => [
          b.betRef,
          b.player.username,
          b.market.eventName,
          b.market.marketType,
          b.selection,
          b.side,
          b.stake,
          b.status,
          b.playerNetPl ?? "0.0000",
          b.placedAt,
        ])
      ),
    };
  }

  if (reportType === "commissions") {
    const items = await collectPaginatedRows(async (page) => {
      const res = await queryCommissionStatementsForActor(actor, {
        commissionType: params.commissionType,
        from: params.from,
        to: params.to,
        page,
        limit: 100,
      });
      return { rows: res.items, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-commissions-${dateTag}.csv`,
      csv: formatReportCsv(
        ["सेटलमेंट Ref", "श्रेणी", "बेट Ref", "खिलाड़ी", "आधार राशि", "कुल कमीशन", "स्थिति", "समय"],
        items.map((i) => [
          i.settlementRef,
          i.commissionType,
          i.bet.betRef,
          i.bet.player.username,
          i.basisAmount,
          i.totalCommission,
          i.status,
          i.settledAt,
        ])
      ),
    };
  }

  if (reportType === "pl") {
    const res = await queryPlSettlementReportForActor(actor, {
      playerId: params.userId,
      from: params.from,
      to: params.to,
      limit: 100,
    });
    return {
      filename: `odfun-pl-settlements-${dateTag}.csv`,
      csv: formatReportCsv(
        ["सेटलमेंट Ref", "बेट Ref", "खिलाड़ी", "प्लेयर नेट P&L", "अपलाइन पूल", "स्थिति", "समय"],
        res.settlements.map((s) => [
          s.settlementRef,
          s.bet.betRef,
          s.bet.player.username,
          s.playerNetPl,
          s.uplinePoolAmount,
          s.status,
          s.settledAt,
        ])
      ),
    };
  }

  if (reportType === "coins") {
    const allocations = await collectPaginatedRows(async (page) => {
      const res = await listCoinAllocationsForActor(actor, {
        userId: params.userId,
        from: params.from,
        to: params.to,
        page,
        limit: 100,
      });
      return { rows: res.allocations, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-coin-transfers-${dateTag}.csv`,
      csv: formatReportCsv(
        ["Ref", "दिशा", "से", "को", "राशि (Coins)", "टिप्पणी", "समय"],
        allocations.map((a) => [
          a.transactionRef,
          a.direction,
          a.fromUser.username,
          a.toUser.username,
          a.amount,
          a.remarks ?? "",
          a.createdAt,
        ])
      ),
    };
  }

  if (reportType === "cash") {
    const transactions = await collectPaginatedRows(async (page) => {
      const res = await listCashTransactionsForActor(actor, {
        userId: params.userId,
        from: params.from,
        to: params.to,
        page,
        limit: 100,
      });
      return { rows: res.transactions, totalPages: res.pagination.totalPages };
    });
    return {
      filename: `odfun-cash-transactions-${dateTag}.csv`,
      csv: formatReportCsv(
        ["Ref", "माता-पिता", "चाइल्ड", "राशि", "माध्यम", "स्थिति", "दिनांक"],
        transactions.map((t) => [
          t.transactionRef,
          t.parentUser.username,
          t.childUser.username,
          t.amount,
          t.paymentMethod,
          t.status,
          t.transactionDate,
        ])
      ),
    };
  }

  const entries = await collectPaginatedRows(async (page) => {
    const res = await queryLedgerEntriesForActor(actor, {
      userId: params.userId,
      from: params.from,
      to: params.to,
      page,
      limit: 100,
    });
    return { rows: res.entries, totalPages: res.pagination.totalPages };
  });
  return {
    filename: `odfun-ledger-${dateTag}.csv`,
    csv: formatReportCsv(
      ["ID", "Ref", "यूज़र", "दिशा", "बकेट", "श्रेणी", "राशि", "शेष", "समय"],
      entries.map((e) => [
        e.id,
        e.transactionRef ?? "",
        e.accountUser?.username ?? "SYSTEM_TREASURY",
        e.direction,
        e.bucket,
        e.category,
        e.amount,
        e.bucketBalanceAfter,
        e.createdAt,
      ])
    ),
  };
}
