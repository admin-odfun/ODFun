import type { Prisma, UserRole } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import {
  ZERO_DECIMAL,
  formatMoney,
  getAccountOperationalBalance,
  getPrimaryBucketForRole,
  toMoneyDecimal,
} from "./money";

const PL_SETTLEMENT_ROLE_ORDER: Record<UserRole, number> = {
  MASTER_ADMIN: 0,
  MASTER: 1,
  SUPER_AGENT: 2,
  AGENT: 3,
  PLAYER: 4,
};

export interface ReconciliationDiscrepancy {
  type:
    | "UNBALANCED_TRANSACTION"
    | "NEGATIVE_BALANCE"
    | "ACCOUNT_LEDGER_MISMATCH"
    | "LATEST_ENTRY_SNAPSHOT_MISMATCH"
    | "SYSTEM_CONSERVATION_MISMATCH"
    | "CASH_CONSERVATION_MISMATCH"
    | "CASH_PAIRWISE_NET_MISMATCH"
    | "PL_SHARE_CONSERVATION_MISMATCH"
    | "PL_SETTLEMENT_POOL_MISMATCH"
    | "PL_PAIRWISE_NET_MISMATCH"
    | "COMMISSION_CONSERVATION_MISMATCH"
    | "COMMISSION_DISTRIBUTION_MISMATCH"
    | "COMMISSION_PAIRWISE_NET_MISMATCH";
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
    plShareConservationRows,
    cashPairwiseRows,
    pcbRows,
    activePlSettlements,
    commConservationRows,
    activeCommissionSettlements,
    commPairwiseRows,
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
        bet_settlement_treasury_net: Prisma.Decimal;
      }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE -amount END), 0) AS treasury_net_issued,
        COALESCE(SUM(CASE WHEN category = 'OPENING_BALANCE' AND direction = 'DEBIT' THEN amount WHEN category = 'OPENING_BALANCE' AND direction = 'CREDIT' THEN -amount ELSE 0 END), 0) AS opening_balance_issued,
        COALESCE(SUM(CASE WHEN category = 'COIN_SUPPLY' AND direction = 'DEBIT' THEN amount WHEN category = 'COIN_SUPPLY' AND direction = 'CREDIT' THEN -amount ELSE 0 END), 0) AS manual_supply_issued,
        COALESCE(SUM(CASE WHEN category = 'BET_SETTLEMENT' AND direction = 'DEBIT' THEN amount WHEN category = 'BET_SETTLEMENT' AND direction = 'CREDIT' THEN -amount ELSE 0 END), 0) AS bet_settlement_treasury_net
      FROM ledger_entries
      WHERE account_scope = 'SYSTEM_TREASURY'
        AND bucket IN ('COINS', 'WALLET')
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
        pl_credits: Prisma.Decimal;
        pl_debits: Prisma.Decimal;
      }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) AS pl_credits,
        COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) AS pl_debits
      FROM ledger_entries
      WHERE bucket = 'PL_SHARE'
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
        plNet: true,
        matchCommNet: true,
        sessionCommNet: true,
        casinoCommNet: true,
      },
    }),
    prisma.pLSettlement.findMany({
      where: { status: "POSTED" },
      include: {
        distributions: true,
        bet: { select: { id: true, betRef: true, playerNetPl: true } },
      },
    }),
    prisma.$queryRaw<
      Array<{
        bucket: string;
        credits: Prisma.Decimal;
        debits: Prisma.Decimal;
      }>
    >`
      SELECT
        bucket::text AS bucket,
        COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) AS credits,
        COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) AS debits
      FROM ledger_entries
      WHERE bucket IN ('MATCH_COMM', 'SESSION_COMM', 'CASINO_COMM')
      GROUP BY bucket
    `,
    prisma.commissionSettlement.findMany({
      where: { status: "POSTED" },
      include: {
        distributions: true,
      },
    }),
    prisma.$queryRaw<
      Array<{
        parent_user_id: string;
        child_user_id: string;
        bucket: string;
        expected_net: Prisma.Decimal;
      }>
    >`
      SELECT
        account_user_id AS parent_user_id,
        counterparty_user_id AS child_user_id,
        bucket::text AS bucket,
        COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0) AS expected_net
      FROM ledger_entries
      WHERE account_scope = 'USER'
        AND bucket IN ('MATCH_COMM', 'SESSION_COMM', 'CASINO_COMM')
        AND category IN ('MATCH_COMMISSION', 'SESSION_COMMISSION', 'CASINO_COMMISSION')
        AND direction = 'DEBIT'
        AND counterparty_user_id IS NOT NULL
      GROUP BY account_user_id, counterparty_user_id, bucket
      UNION ALL
      SELECT
        account_user_id AS parent_user_id,
        counterparty_user_id AS child_user_id,
        bucket::text AS bucket,
        COALESCE(SUM(amount), 0) AS expected_net
      FROM ledger_entries
      WHERE account_scope = 'USER'
        AND bucket IN ('MATCH_COMM', 'SESSION_COMM', 'CASINO_COMM')
        AND category = 'REVERSAL'
        AND direction = 'CREDIT'
        AND counterparty_user_id IS NOT NULL
      GROUP BY account_user_id, counterparty_user_id, bucket
    `,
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

    if (user.role === "PLAYER") {
      const exposureKey = `${user.id}:EXPOSURE`;
      const exposureLedgerNet = netMap.get(exposureKey) ?? ZERO_DECIMAL;
      if (!exposure.eq(exposureLedgerNet)) {
        discrepancies.push({
          type: "ACCOUNT_LEDGER_MISMATCH",
          entityId: user.id,
          details: `Exposure balance mismatch for ${user.username} (EXPOSURE).`,
          expected: exposureLedgerNet.toFixed(4),
          actual: exposure.toFixed(4),
        });
      }
      const exposureSnap = latestSnapshotMap.get(exposureKey);
      if (exposureSnap !== undefined && !exposureSnap.eq(exposure)) {
        discrepancies.push({
          type: "LATEST_ENTRY_SNAPSHOT_MISMATCH",
          entityId: user.id,
          details: `Latest EXPOSURE ledger bucket_balance_after mismatch for ${user.username}.`,
          expected: exposure.toFixed(4),
          actual: exposureSnap.toFixed(4),
        });
      }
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
  const betSettlementTreasuryNet = toMoneyDecimal(
    treasuryRows[0]?.bet_settlement_treasury_net ?? 0
  );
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

    const plKey = `${user.id}:PL_SHARE`;
    const plNet = netMap.get(plKey);
    const plSnap = latestSnapshotMap.get(plKey);
    if (plNet !== undefined && plSnap !== undefined && !plSnap.eq(plNet)) {
      discrepancies.push({
        type: "LATEST_ENTRY_SNAPSHOT_MISMATCH",
        entityId: user.id,
        details: `Latest PL_SHARE ledger snapshot mismatch for ${user.username}.`,
        expected: plNet.toFixed(4),
        actual: plSnap.toFixed(4),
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

  // 5. Phase 4.4 P&L Settlement conservation & pairwise parent_child_balances.pl_net parity
  const plCredits = toMoneyDecimal(plShareConservationRows[0]?.pl_credits ?? 0);
  const plDebits = toMoneyDecimal(plShareConservationRows[0]?.pl_debits ?? 0);
  if (!plCredits.eq(plDebits)) {
    discrepancies.push({
      type: "PL_SHARE_CONSERVATION_MISMATCH",
      entityId: "PL_SHARE_LEDGER_BUCKET",
      details: "Global PL_SHARE bucket DEBIT and CREDIT totals do not balance.",
      expected: plCredits.toFixed(4),
      actual: plDebits.toFixed(4),
    });
  }

  const expectedPlPairMap = new Map<string, Decimal>();
  for (const settlement of activePlSettlements) {
    const playerNetPl = toMoneyDecimal(settlement.playerNetPl);
    const expectedPool = playerNetPl.negated();
    const storedPool = toMoneyDecimal(settlement.uplinePoolAmount);
    const storedTotal = toMoneyDecimal(settlement.totalDistributed);

    const distSum = settlement.distributions.reduce(
      (acc, d) => acc.plus(toMoneyDecimal(d.amount)),
      ZERO_DECIMAL
    );

    if (!storedPool.eq(expectedPool) || !storedTotal.eq(expectedPool) || !distSum.eq(expectedPool)) {
      discrepancies.push({
        type: "PL_SETTLEMENT_POOL_MISMATCH",
        entityId: settlement.id,
        details: `P&L settlement ${settlement.settlementRef} pool conservation mismatch.`,
        expected: expectedPool.toFixed(4),
        actual: `pool=${storedPool.toFixed(4)}, total=${storedTotal.toFixed(4)}, sum=${distSum.toFixed(4)}`,
      });
    }

    const sortedDist = [...settlement.distributions].sort(
      (a, b) => PL_SETTLEMENT_ROLE_ORDER[a.role] - PL_SETTLEMENT_ROLE_ORDER[b.role]
    );
    let cumulativePassUp = ZERO_DECIMAL;
    for (let i = 0; i < sortedDist.length - 1; i++) {
      const upper = sortedDist[i]!;
      const lower = sortedDist[i + 1]!;
      cumulativePassUp = cumulativePassUp.plus(toMoneyDecimal(upper.amount));
      const pKey = `${upper.beneficiaryUserId}:${lower.beneficiaryUserId}`;
      expectedPlPairMap.set(
        pKey,
        (expectedPlPairMap.get(pKey) ?? ZERO_DECIMAL).plus(cumulativePassUp)
      );
    }
  }

  const actualPlPairMap = new Map<string, Decimal>();
  for (const row of pcbRows) {
    actualPlPairMap.set(
      `${row.parentUserId}:${row.childUserId}`,
      toMoneyDecimal(row.plNet)
    );
  }
  const allPlPairKeys = new Set([...expectedPlPairMap.keys(), ...actualPlPairMap.keys()]);
  for (const pairKey of allPlPairKeys) {
    const expectedNet = expectedPlPairMap.get(pairKey) ?? ZERO_DECIMAL;
    const actualNet = actualPlPairMap.get(pairKey) ?? ZERO_DECIMAL;
    if (!expectedNet.eq(actualNet)) {
      discrepancies.push({
        type: "PL_PAIRWISE_NET_MISMATCH",
        entityId: pairKey,
        details: `Parent-child pl_net mismatch for pair ${pairKey}.`,
        expected: expectedNet.toFixed(4),
        actual: actualNet.toFixed(4),
      });
    }
  }

  // 6. Phase 6 & Phase 7 Match, Session & Casino Commission conservation & pairwise parity
  let matchCommCredits = ZERO_DECIMAL;
  let matchCommDebits = ZERO_DECIMAL;
  let sessionCommCredits = ZERO_DECIMAL;
  let sessionCommDebits = ZERO_DECIMAL;
  let casinoCommCredits = ZERO_DECIMAL;
  let casinoCommDebits = ZERO_DECIMAL;

  for (const row of commConservationRows) {
    if (row.bucket === "MATCH_COMM") {
      matchCommCredits = toMoneyDecimal(row.credits);
      matchCommDebits = toMoneyDecimal(row.debits);
    } else if (row.bucket === "SESSION_COMM") {
      sessionCommCredits = toMoneyDecimal(row.credits);
      sessionCommDebits = toMoneyDecimal(row.debits);
    } else if (row.bucket === "CASINO_COMM") {
      casinoCommCredits = toMoneyDecimal(row.credits);
      casinoCommDebits = toMoneyDecimal(row.debits);
    }
  }

  if (!matchCommCredits.eq(matchCommDebits)) {
    discrepancies.push({
      type: "COMMISSION_CONSERVATION_MISMATCH",
      entityId: "MATCH_COMM_LEDGER_BUCKET",
      details: "Global MATCH_COMM bucket DEBIT and CREDIT totals do not balance.",
      expected: matchCommCredits.toFixed(4),
      actual: matchCommDebits.toFixed(4),
    });
  }

  if (!sessionCommCredits.eq(sessionCommDebits)) {
    discrepancies.push({
      type: "COMMISSION_CONSERVATION_MISMATCH",
      entityId: "SESSION_COMM_LEDGER_BUCKET",
      details: "Global SESSION_COMM bucket DEBIT and CREDIT totals do not balance.",
      expected: sessionCommCredits.toFixed(4),
      actual: sessionCommDebits.toFixed(4),
    });
  }

  if (!casinoCommCredits.eq(casinoCommDebits)) {
    discrepancies.push({
      type: "COMMISSION_CONSERVATION_MISMATCH",
      entityId: "CASINO_COMM_LEDGER_BUCKET",
      details: "Global CASINO_COMM bucket DEBIT and CREDIT totals do not balance.",
      expected: casinoCommCredits.toFixed(4),
      actual: casinoCommDebits.toFixed(4),
    });
  }

  for (const user of usersWithAccounts) {
    for (const commBucket of ["MATCH_COMM", "SESSION_COMM", "CASINO_COMM"] as const) {
      const key = `${user.id}:${commBucket}`;
      const net = netMap.get(key);
      const snap = latestSnapshotMap.get(key);
      if (net !== undefined && snap !== undefined && !snap.eq(net)) {
        discrepancies.push({
          type: "LATEST_ENTRY_SNAPSHOT_MISMATCH",
          entityId: user.id,
          details: `Latest ${commBucket} ledger snapshot mismatch for ${user.username}.`,
          expected: net.toFixed(4),
          actual: snap.toFixed(4),
        });
      }
    }
  }

  for (const cs of activeCommissionSettlements) {
    const netDistSum = cs.distributions.reduce(
      (acc, d) => acc.plus(toMoneyDecimal(d.commissionAmount)),
      ZERO_DECIMAL
    );
    if (!netDistSum.eq(ZERO_DECIMAL)) {
      discrepancies.push({
        type: "COMMISSION_DISTRIBUTION_MISMATCH",
        entityId: cs.id,
        details: `CommissionSettlement ${cs.settlementRef} distributions do not sum to 0.0000.`,
        expected: "0.0000",
        actual: netDistSum.toFixed(4),
      });
    }
  }

  const expectedMatchPairMap = new Map<string, Decimal>();
  const expectedSessionPairMap = new Map<string, Decimal>();
  const expectedCasinoPairMap = new Map<string, Decimal>();
  for (const row of commPairwiseRows) {
    const pairKey = `${row.parent_user_id}:${row.child_user_id}`;
    const val = toMoneyDecimal(row.expected_net);
    if (row.bucket === "MATCH_COMM") {
      expectedMatchPairMap.set(pairKey, (expectedMatchPairMap.get(pairKey) ?? ZERO_DECIMAL).plus(val));
    } else if (row.bucket === "SESSION_COMM") {
      expectedSessionPairMap.set(pairKey, (expectedSessionPairMap.get(pairKey) ?? ZERO_DECIMAL).plus(val));
    } else if (row.bucket === "CASINO_COMM") {
      expectedCasinoPairMap.set(pairKey, (expectedCasinoPairMap.get(pairKey) ?? ZERO_DECIMAL).plus(val));
    }
  }

  const actualMatchPairMap = new Map<string, Decimal>();
  const actualSessionPairMap = new Map<string, Decimal>();
  const actualCasinoPairMap = new Map<string, Decimal>();
  for (const row of pcbRows) {
    const pairKey = `${row.parentUserId}:${row.childUserId}`;
    actualMatchPairMap.set(pairKey, toMoneyDecimal(row.matchCommNet));
    actualSessionPairMap.set(pairKey, toMoneyDecimal(row.sessionCommNet));
    actualCasinoPairMap.set(pairKey, toMoneyDecimal(row.casinoCommNet));
  }

  for (const pairKey of new Set([...expectedMatchPairMap.keys(), ...actualMatchPairMap.keys()])) {
    const expectedNet = expectedMatchPairMap.get(pairKey) ?? ZERO_DECIMAL;
    const actualNet = actualMatchPairMap.get(pairKey) ?? ZERO_DECIMAL;
    if (!expectedNet.eq(actualNet)) {
      discrepancies.push({
        type: "COMMISSION_PAIRWISE_NET_MISMATCH",
        entityId: pairKey,
        details: `Parent-child match_comm_net mismatch for pair ${pairKey}.`,
        expected: expectedNet.toFixed(4),
        actual: actualNet.toFixed(4),
      });
    }
  }

  for (const pairKey of new Set([...expectedSessionPairMap.keys(), ...actualSessionPairMap.keys()])) {
    const expectedNet = expectedSessionPairMap.get(pairKey) ?? ZERO_DECIMAL;
    const actualNet = actualSessionPairMap.get(pairKey) ?? ZERO_DECIMAL;
    if (!expectedNet.eq(actualNet)) {
      discrepancies.push({
        type: "COMMISSION_PAIRWISE_NET_MISMATCH",
        entityId: pairKey,
        details: `Parent-child session_comm_net mismatch for pair ${pairKey}.`,
        expected: expectedNet.toFixed(4),
        actual: actualNet.toFixed(4),
      });
    }
  }

  for (const pairKey of new Set([...expectedCasinoPairMap.keys(), ...actualCasinoPairMap.keys()])) {
    const expectedNet = expectedCasinoPairMap.get(pairKey) ?? ZERO_DECIMAL;
    const actualNet = actualCasinoPairMap.get(pairKey) ?? ZERO_DECIMAL;
    if (!expectedNet.eq(actualNet)) {
      discrepancies.push({
        type: "COMMISSION_PAIRWISE_NET_MISMATCH",
        entityId: pairKey,
        details: `Parent-child casino_comm_net mismatch for pair ${pairKey}.`,
        expected: expectedNet.toFixed(4),
        actual: actualNet.toFixed(4),
      });
    }
  }

  const status = discrepancies.length === 0 ? "PASS" : "DISCREPANCY";
  const summary = {
    checkedTransactions: txSums.length,
    checkedAccounts: usersWithAccounts.filter((u) => u.account !== null).length,
    checkedPlSettlements: activePlSettlements.length,
    checkedCommissionSettlements: activeCommissionSettlements.length,
    openingBalanceIssued: formatMoney(openingBalanceIssued, 4),
    manualCoinSupplyIssued: formatMoney(manualCoinSupplyIssued, 4),
    betSettlementTreasuryNet: formatMoney(betSettlementTreasuryNet, 4),
    treasuryNetIssued: formatMoney(treasuryIssued, 4),
    totalUserHoldings: formatMoney(totalUserHoldings, 4),
    totalCoinsHoldings: formatMoney(totalCoinsHoldings, 4),
    totalWalletHoldings: formatMoney(totalWalletHoldings, 4),
    cashTotalVolume: formatMoney(cashCredits, 4),
    cashConservationDiff: formatMoney(cashCredits.minus(cashDebits), 4),
    plShareTotalVolume: formatMoney(plCredits, 4),
    plShareConservationDiff: formatMoney(plCredits.minus(plDebits), 4),
    matchCommTotalVolume: formatMoney(matchCommCredits, 4),
    matchCommConservationDiff: formatMoney(matchCommCredits.minus(matchCommDebits), 4),
    sessionCommTotalVolume: formatMoney(sessionCommCredits, 4),
    sessionCommConservationDiff: formatMoney(sessionCommCredits.minus(sessionCommDebits), 4),
    casinoCommTotalVolume: formatMoney(casinoCommCredits, 4),
    casinoCommConservationDiff: formatMoney(casinoCommCredits.minus(casinoCommDebits), 4),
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
