import type { Prisma } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import {
  ZERO_DECIMAL,
  formatMoney,
  getAccountOperationalBalance,
  getPrimaryBucketForRole,
  toMoneyDecimal,
} from "./money";

export interface ReconciliationDiscrepancy {
  type:
    | "UNBALANCED_TRANSACTION"
    | "NEGATIVE_BALANCE"
    | "ACCOUNT_LEDGER_MISMATCH"
    | "LATEST_ENTRY_SNAPSHOT_MISMATCH"
    | "SYSTEM_CONSERVATION_MISMATCH"
    | "CASH_CONSERVATION_MISMATCH"
    | "CASH_PAIRWISE_NET_MISMATCH";
  entityId: string;
  details: string;
  expected: string;
  actual: string;
}

export async function runReconciliationCheck(options?: { persistRun?: boolean }) {
  const persistRun = options?.persistRun ?? true;
  const discrepancies: ReconciliationDiscrepancy[] = [];

  // 1. Verify every FinancialTransaction header balances and matches sum(DEBIT) == sum(CREDIT) in ledger_entries
  const txSums = await prisma.$queryRaw<
    Array<{
      id: string;
      transaction_ref: string;
      header_debit: Prisma.Decimal;
      header_credit: Prisma.Decimal;
      entries_debit: Prisma.Decimal;
      entries_credit: Prisma.Decimal;
    }>
  >`
    SELECT
      ft.id,
      ft.transaction_ref,
      ft.total_debit AS header_debit,
      ft.total_credit AS header_credit,
      COALESCE(SUM(CASE WHEN le.direction = 'DEBIT' THEN le.amount ELSE 0 END), 0) AS entries_debit,
      COALESCE(SUM(CASE WHEN le.direction = 'CREDIT' THEN le.amount ELSE 0 END), 0) AS entries_credit
    FROM financial_transactions ft
    LEFT JOIN ledger_entries le ON le.financial_transaction_id = ft.id
    GROUP BY ft.id, ft.transaction_ref, ft.total_debit, ft.total_credit
  `;

  for (const row of txSums) {
    const hDebit = toMoneyDecimal(row.header_debit);
    const hCredit = toMoneyDecimal(row.header_credit);
    const eDebit = toMoneyDecimal(row.entries_debit);
    const eCredit = toMoneyDecimal(row.entries_credit);

    if (!hDebit.eq(hCredit) || !eDebit.eq(eCredit) || !hDebit.eq(eDebit) || hDebit.lte(0)) {
      discrepancies.push({
        type: "UNBALANCED_TRANSACTION",
        entityId: row.id,
        details: `Transaction ${row.transaction_ref} debit/credit mismatch.`,
        expected: hDebit.toFixed(4),
        actual: `hC=${hCredit.toFixed(4)}, eD=${eDebit.toFixed(4)}, eC=${eCredit.toFixed(4)}`,
      });
    }
  }

  // 2. Compare every user Account primary operational balance with net ledger entries & latest snapshot
  const [
    usersWithAccounts,
    ledgerNetRows,
    latestEntryRows,
    treasuryRows,
    cashConservationRows,
    cashPairwiseRows,
    pcbRows,
  ] = await Promise.all([
    prisma.user.findMany({
      include: { account: true },
    }),
    prisma.$queryRaw<
      Array<{
        account_user_id: string;
        bucket: string;
        net_balance: Prisma.Decimal;
      }>
    >`
      SELECT
        account_user_id,
        bucket::text AS bucket,
        COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS net_balance
      FROM ledger_entries
      WHERE account_scope = 'USER' AND account_user_id IS NOT NULL
      GROUP BY account_user_id, bucket
    `,
    prisma.$queryRaw<
      Array<{
        account_user_id: string;
        bucket: string;
        bucket_balance_after: Prisma.Decimal;
      }>
    >`
      SELECT DISTINCT ON (account_user_id, bucket)
        account_user_id,
        bucket::text AS bucket,
        bucket_balance_after
      FROM ledger_entries
      WHERE account_scope = 'USER' AND account_user_id IS NOT NULL
      ORDER BY account_user_id, bucket, created_at DESC, id DESC
    `,
    prisma.$queryRaw<
      Array<{
        treasury_net_issued: Prisma.Decimal;
        opening_balance_issued: Prisma.Decimal;
        manual_supply_issued: Prisma.Decimal;
      }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE -amount END), 0) AS treasury_net_issued,
        COALESCE(SUM(CASE WHEN category = 'OPENING_BALANCE' AND direction = 'DEBIT' THEN amount WHEN category = 'OPENING_BALANCE' AND direction = 'CREDIT' THEN -amount ELSE 0 END), 0) AS opening_balance_issued,
        COALESCE(SUM(CASE WHEN category = 'COIN_SUPPLY' AND direction = 'DEBIT' THEN amount WHEN category = 'COIN_SUPPLY' AND direction = 'CREDIT' THEN -amount ELSE 0 END), 0) AS manual_supply_issued
      FROM ledger_entries
      WHERE account_scope = 'SYSTEM_TREASURY'
    `,
    prisma.$queryRaw<
      Array<{
        cash_credits: Prisma.Decimal;
        cash_debits: Prisma.Decimal;
      }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) AS cash_credits,
        COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) AS cash_debits
      FROM ledger_entries
      WHERE bucket = 'CASH'
    `,
    prisma.$queryRaw<
      Array<{
        parent_user_id: string;
        child_user_id: string;
        expected_cash_net: Prisma.Decimal;
      }>
    >`
      SELECT
        parent_user_id,
        child_user_id,
        COALESCE(SUM(CASE WHEN direction = 'CHILD_TO_PARENT' THEN amount ELSE -amount END), 0) AS expected_cash_net
      FROM cash_transactions
      WHERE status <> 'REVERSED'
      GROUP BY parent_user_id, child_user_id
    `,
    prisma.parentChildBalance.findMany({
      select: {
        parentUserId: true,
        childUserId: true,
        cashNet: true,
      },
    }),
  ]);

  const netMap = new Map<string, Decimal>();
  for (const row of ledgerNetRows) {
    netMap.set(`${row.account_user_id}:${row.bucket}`, toMoneyDecimal(row.net_balance));
  }

  const latestSnapshotMap = new Map<string, Decimal>();
  for (const row of latestEntryRows) {
    latestSnapshotMap.set(
      `${row.account_user_id}:${row.bucket}`,
      toMoneyDecimal(row.bucket_balance_after)
    );
  }

  let totalUserHoldings = ZERO_DECIMAL;
  let totalCoinsHoldings = ZERO_DECIMAL;
  let totalWalletHoldings = ZERO_DECIMAL;

  for (const user of usersWithAccounts) {
    if (!user.account) continue;

    const coins = toMoneyDecimal(user.account.availableCoins);
    const wallet = toMoneyDecimal(user.account.walletBalance);
    const exposure = toMoneyDecimal(user.account.exposureLocked);

    if (coins.lt(0) || wallet.lt(0) || exposure.lt(0)) {
      discrepancies.push({
        type: "NEGATIVE_BALANCE",
        entityId: user.id,
        details: `Negative balance detected for ${user.username}.`,
        expected: ">= 0.0000",
        actual: `coins=${coins.toFixed(4)}, wallet=${wallet.toFixed(4)}, exposure=${exposure.toFixed(4)}`,
      });
    }

    const bucket = getPrimaryBucketForRole(user.role);
    const key = `${user.id}:${bucket}`;
    const accountBalance = getAccountOperationalBalance(user.role, user.account);
    const ledgerNet = netMap.get(key) ?? ZERO_DECIMAL;

    if (!accountBalance.eq(ledgerNet)) {
      discrepancies.push({
        type: "ACCOUNT_LEDGER_MISMATCH",
        entityId: user.id,
        details: `Account balance mismatch for ${user.username} (${bucket}).`,
        expected: ledgerNet.toFixed(4),
        actual: accountBalance.toFixed(4),
      });
    }

    const latestSnap = latestSnapshotMap.get(key);
    if (latestSnap !== undefined && !latestSnap.eq(accountBalance)) {
      discrepancies.push({
        type: "LATEST_ENTRY_SNAPSHOT_MISMATCH",
        entityId: user.id,
        details: `Latest ledger bucket_balance_after mismatch for ${user.username}.`,
        expected: accountBalance.toFixed(4),
        actual: latestSnap.toFixed(4),
      });
    }

    if (user.role === "CLIENT") {
      totalWalletHoldings = totalWalletHoldings.plus(wallet).plus(exposure);
    } else {
      totalCoinsHoldings = totalCoinsHoldings.plus(coins);
    }
    totalUserHoldings = totalUserHoldings.plus(coins).plus(wallet).plus(exposure);
  }

  // 3. System conservation check: Net treasury coins issued == Sum of all user primary balances + exposure
  const treasuryIssued = toMoneyDecimal(treasuryRows[0]?.treasury_net_issued ?? 0);
  const openingBalanceIssued = toMoneyDecimal(treasuryRows[0]?.opening_balance_issued ?? 0);
  const manualCoinSupplyIssued = toMoneyDecimal(treasuryRows[0]?.manual_supply_issued ?? 0);
  if (!treasuryIssued.eq(totalUserHoldings)) {
    discrepancies.push({
      type: "SYSTEM_CONSERVATION_MISMATCH",
      entityId: "SYSTEM_TREASURY",
      details: "Total user holdings do not equal net treasury issuance.",
      expected: treasuryIssued.toFixed(4),
      actual: totalUserHoldings.toFixed(4),
    });
  }

  // 4. Cash bucket conservation check & pairwise parent_child_balances.cash_net parity
  const cashCredits = toMoneyDecimal(cashConservationRows[0]?.cash_credits ?? 0);
  const cashDebits = toMoneyDecimal(cashConservationRows[0]?.cash_debits ?? 0);
  if (!cashCredits.eq(cashDebits)) {
    discrepancies.push({
      type: "CASH_CONSERVATION_MISMATCH",
      entityId: "CASH_LEDGER_BUCKET",
      details: "Global CASH bucket DEBIT and CREDIT totals do not balance.",
      expected: cashCredits.toFixed(4),
      actual: cashDebits.toFixed(4),
    });
  }

  for (const user of usersWithAccounts) {
    const cashKey = `${user.id}:CASH`;
    const cashNet = netMap.get(cashKey);
    const cashSnap = latestSnapshotMap.get(cashKey);
    if (cashNet !== undefined && cashSnap !== undefined && !cashSnap.eq(cashNet)) {
      discrepancies.push({
        type: "LATEST_ENTRY_SNAPSHOT_MISMATCH",
        entityId: user.id,
        details: `Latest CASH ledger snapshot mismatch for ${user.username}.`,
        expected: cashNet.toFixed(4),
        actual: cashSnap.toFixed(4),
      });
    }
  }

  const expectedCashPairMap = new Map<string, Decimal>();
  for (const row of cashPairwiseRows) {
    expectedCashPairMap.set(
      `${row.parent_user_id}:${row.child_user_id}`,
      toMoneyDecimal(row.expected_cash_net)
    );
  }
  const actualCashPairMap = new Map<string, Decimal>();
  for (const row of pcbRows) {
    actualCashPairMap.set(
      `${row.parentUserId}:${row.childUserId}`,
      toMoneyDecimal(row.cashNet)
    );
  }
  const allPairKeys = new Set([...expectedCashPairMap.keys(), ...actualCashPairMap.keys()]);
  for (const pairKey of allPairKeys) {
    const expectedNet = expectedCashPairMap.get(pairKey) ?? ZERO_DECIMAL;
    const actualNet = actualCashPairMap.get(pairKey) ?? ZERO_DECIMAL;
    if (!expectedNet.eq(actualNet)) {
      discrepancies.push({
        type: "CASH_PAIRWISE_NET_MISMATCH",
        entityId: pairKey,
        details: `Parent-child cash_net mismatch for pair ${pairKey}.`,
        expected: expectedNet.toFixed(4),
        actual: actualNet.toFixed(4),
      });
    }
  }

  const status = discrepancies.length === 0 ? "PASS" : "DISCREPANCY";
  const summary = {
    checkedTransactions: txSums.length,
    checkedAccounts: usersWithAccounts.filter((u) => u.account !== null).length,
    openingBalanceIssued: formatMoney(openingBalanceIssued, 4),
    manualCoinSupplyIssued: formatMoney(manualCoinSupplyIssued, 4),
    treasuryNetIssued: formatMoney(treasuryIssued, 4),
    totalUserHoldings: formatMoney(totalUserHoldings, 4),
    totalCoinsHoldings: formatMoney(totalCoinsHoldings, 4),
    totalWalletHoldings: formatMoney(totalWalletHoldings, 4),
    cashTotalVolume: formatMoney(cashCredits, 4),
    cashConservationDiff: formatMoney(cashCredits.minus(cashDebits), 4),
    discrepancies,
  };

  if (persistRun) {
    const saved = await prisma.reconciliationRun.create({
      data: {
        status,
        discrepanciesCount: discrepancies.length,
        summary: summary as unknown as Prisma.InputJsonValue,
      },
    });
    return {
      runId: saved.id,
      status: saved.status,
      discrepanciesCount: saved.discrepanciesCount,
      summary,
      runAt: saved.runAt.toISOString(),
    };
  }

  return {
    runId: null,
    status,
    discrepanciesCount: discrepancies.length,
    summary,
    runAt: new Date().toISOString(),
  };
}

export async function listRecentReconciliationRuns(limit = 10) {
  const runs = await prisma.reconciliationRun.findMany({
    orderBy: { runAt: "desc" },
    take: Math.min(50, Math.max(1, limit)),
  });

  return runs.map((run) => ({
    runId: run.id,
    status: run.status,
    discrepanciesCount: run.discrepanciesCount,
    summary: run.summary,
    runAt: run.runAt.toISOString(),
  }));
}
