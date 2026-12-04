import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resetServerEnvCacheForTests } from "@/lib/env";
import { resetRateLimitForTests } from "@/server/auth/rate-limit";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import {
  createCashTransaction,
  getCashReportsForActor,
  getCashSummaryForActor,
  getCashTransactionDetailForActor,
  listCashTransactionsForActor,
} from "@/server/finance/cash-transaction.service";
import { executeCoinOperation } from "@/server/finance/coin-allocation.service";
import { executeCoinSupply } from "@/server/finance/coin-supply.service";
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import {
  AccountStatusError,
  FinanceConflictError,
  FinanceForbiddenError,
  FinanceValidationError,
} from "@/server/finance/errors";

const TEST_META: RequestMeta = {
  ipAddress: "127.0.0.1",
  userAgent: "Vitest-Phase42-CashIntegration/1.0",
  requestId: "req-p42-int-001",
};

function actorFromUser(
  user: Pick<User, "id" | "username" | "email" | "fullName" | "role" | "status" | "parentId"> & {
    preferredLocale?: string;
  }
): AuthenticatedActor {
  return {
    sessionId: "p42-int-sess",
    userId: user.id,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    status: user.status,
    preferredLocale: user.preferredLocale ?? "hi-en",
    parentId: user.parentId,
  };
}

let dbAvailable = false;

describe("Phase 4.2 Integration Tests — Shared Cash Ledger, Opposite Perspectives, Separation & Concurrency", () => {
  beforeAll(async () => {
    resetServerEnvCacheForTests();
    await resetRateLimitForTests();
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbAvailable = true;
    } catch {
      dbAvailable = false;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("records single shared Parent-Child cash transaction, renders opposite perspectives, enforces DB immutability, and isolates from Coin Wallet", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterA = await prisma.user.findUniqueOrThrow({ where: { username: "master_a" } });
    const masterB = await prisma.user.findUniqueOrThrow({ where: { username: "master_b" } });
    const superA = await prisma.user.findUniqueOrThrow({ where: { username: "superagent_a" } });
    const agentA = await prisma.user.findUniqueOrThrow({ where: { username: "agent_a" } });
    const playerA = await prisma.user.findUniqueOrThrow({ where: { username: "player_a" } });
    const suffix = Date.now().toString().slice(-6);

    const [agentAccBefore, superAccBefore, playerAccBefore] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { userId: agentA.id } }),
      prisma.account.findUniqueOrThrow({ where: { userId: superA.id } }),
      prisma.account.findUniqueOrThrow({ where: { userId: playerA.id } }),
    ]);

    const agentSummaryBefore = await getCashSummaryForActor(actorFromUser(agentA));
    const superSummaryBefore = await getCashSummaryForActor(actorFromUser(superA));

    // 1. Agent A records ₹10,000 Cash Paid to direct parent Super Agent A
    const paidRes = await createCashTransaction(actorFromUser(agentA), TEST_META, {
      perspectiveType: "CASH_PAID",
      counterpartyUserId: superA.id,
      amount: "10000.2500",
      paymentMethod: "UPI",
      externalRef: `UTR-INT-${suffix}`,
      notes: "Phase 4.2 integration cash settlement",
      idempotencyKey: `p42-paid-${suffix}`,
    });
    expect(paidRes.statusCode).toBe(201);
    const sharedTx = paidRes.body.cashTransaction as {
      id: string;
      financialTransactionId: string;
      transactionRef: string;
      viewerPerspective: string;
      status: string;
      amount: string;
    };
    expect(sharedTx.transactionRef).toMatch(/^TXN-CASH-/);
    expect(sharedTx.viewerPerspective).toBe("CASH_PAID");
    expect(sharedTx.status).toBe("RECORDED");
    expect(sharedTx.amount).toBe("10000.2500");

    // 2. Verify ONE cash_transactions row + ONE balanced financial_transactions row + TWO ledger_entries
    const ledgerCount = await prisma.ledgerEntry.count({
      where: { financialTransactionId: sharedTx.financialTransactionId },
    });
    expect(ledgerCount).toBe(2);

    const ft = await prisma.financialTransaction.findUniqueOrThrow({
      where: { id: sharedTx.financialTransactionId },
    });
    expect(ft.category).toBe("CASH_SETTLEMENT");
    expect(new Decimal(ft.totalDebit.toString()).eq(new Decimal("10000.2500"))).toBe(true);
    expect(new Decimal(ft.totalCredit.toString()).eq(new Decimal("10000.2500"))).toBe(true);

    // 3. Verify opposite participant (Super Agent A) sees EXACT SAME transaction as CASH_RECEIVED
    const superList = await listCashTransactionsForActor(actorFromUser(superA), {
      search: sharedTx.transactionRef,
    });
    expect(superList.transactions).toHaveLength(1);
    expect(superList.transactions[0].id).toBe(sharedTx.id);
    expect(superList.transactions[0].viewerPerspective).toBe("CASH_RECEIVED");

    const superDetail = await getCashTransactionDetailForActor(
      actorFromUser(superA),
      sharedTx.id
    );
    expect(superDetail.cashTransaction.viewerPerspective).toBe("CASH_RECEIVED");
    expect(superDetail.cashTransaction.payerUser.id).toBe(agentA.id);
    expect(superDetail.cashTransaction.receiverUser.id).toBe(superA.id);

    // 4. Verify gross Received / Paid deltas without double-counting
    const agentSummaryAfter = await getCashSummaryForActor(actorFromUser(agentA));
    const superSummaryAfter = await getCashSummaryForActor(actorFromUser(superA));
    expect(
      new Decimal(agentSummaryAfter.grossCashPaid)
        .minus(agentSummaryBefore.grossCashPaid)
        .toFixed(4)
    ).toBe("10000.2500");
    expect(
      new Decimal(superSummaryAfter.grossCashReceived)
        .minus(superSummaryBefore.grossCashReceived)
        .toFixed(4)
    ).toBe("10000.2500");

    // 5. Idempotency replay & conflict
    const replay = await createCashTransaction(actorFromUser(agentA), TEST_META, {
      perspectiveType: "CASH_PAID",
      counterpartyUserId: superA.id,
      amount: "10000.2500",
      paymentMethod: "UPI",
      externalRef: `UTR-INT-${suffix}`,
      notes: "Phase 4.2 integration cash settlement",
      idempotencyKey: `p42-paid-${suffix}`,
    });
    expect(replay.replayed).toBe(true);

    await expect(
      createCashTransaction(actorFromUser(agentA), TEST_META, {
        perspectiveType: "CASH_PAID",
        counterpartyUserId: superA.id,
        amount: "9999.0000",
        paymentMethod: "UPI",
        idempotencyKey: `p42-paid-${suffix}`,
      })
    ).rejects.toThrow(FinanceConflictError);

    // 6. Verify Agent can record Cash Received from Client A & Client A can read self record (read-only)
    const clientCashRes = await createCashTransaction(actorFromUser(agentA), TEST_META, {
      perspectiveType: "CASH_RECEIVED",
      counterpartyUserId: playerA.id,
      amount: "500.0000",
      paymentMethod: "CASH",
      idempotencyKey: `p42-cli-${suffix}`,
    });
    const clientCashId = (clientCashRes.body.cashTransaction as { id: string }).id;
    const playerDetail = await getCashTransactionDetailForActor(
      actorFromUser(playerA),
      clientCashId
    );
    expect(playerDetail.cashTransaction.viewerPerspective).toBe("CASH_PAID");

    // Cross-branch & unauthorized checks
    await expect(
      getCashTransactionDetailForActor(actorFromUser(masterB), sharedTx.id)
    ).rejects.toThrow(FinanceForbiddenError);
    await expect(
      getCashTransactionDetailForActor(actorFromUser(playerA), sharedTx.id)
    ).rejects.toThrow(FinanceForbiddenError);
    await expect(
      createCashTransaction(actorFromUser(masterA), TEST_META, {
        perspectiveType: "CASH_PAID",
        counterpartyUserId: agentA.id, // Skip-level forbidden!
        amount: "100",
        paymentMethod: "CASH",
        idempotencyKey: `p42-skip-${suffix}`,
      })
    ).rejects.toThrow(FinanceForbiddenError);

    // 7. Strict Coin vs Cash Separation Check
    const [agentAccAfter, superAccAfter, playerAccAfter] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { userId: agentA.id } }),
      prisma.account.findUniqueOrThrow({ where: { userId: superA.id } }),
      prisma.account.findUniqueOrThrow({ where: { userId: playerA.id } }),
    ]);
    expect(agentAccAfter.availableCoins.toString()).toBe(agentAccBefore.availableCoins.toString());
    expect(superAccAfter.availableCoins.toString()).toBe(superAccBefore.availableCoins.toString());
    expect(playerAccAfter.walletBalance.toString()).toBe(playerAccBefore.walletBalance.toString());

    const cashCountBeforeCoin = await prisma.cashTransaction.count();
    await executeCoinSupply(actorFromUser(masterAdmin), TEST_META, {
      amount: "100",
      idempotencyKey: `p42-sup-sep-${suffix}`,
    });
    await executeCoinOperation(actorFromUser(masterAdmin), TEST_META, {
      targetUserId: masterA.id,
      amount: "100",
      direction: "ALLOCATE",
      idempotencyKey: `p42-alloc-sep-${suffix}`,
    });
    const cashCountAfterCoin = await prisma.cashTransaction.count();
    expect(cashCountAfterCoin).toBe(cashCountBeforeCoin);

    // 8. PostgreSQL Immutability Trigger & CHECK constraint verification
    await expect(
      prisma.$executeRaw`UPDATE cash_transactions SET amount = 1 WHERE id = ${sharedTx.id}::uuid`
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`DELETE FROM cash_transactions WHERE id = ${sharedTx.id}::uuid`
    ).rejects.toThrow();

    // 9. Master Admin Reversal of Cash Transaction + Live Reconciliation PASS (0 discrepancies)
    await reverseFinancialTransaction(actorFromUser(masterAdmin), TEST_META, {
      transactionId: sharedTx.financialTransactionId,
      reason: "Phase 4.2 integration reversal check",
      idempotencyKey: `p42-rev-${suffix}`,
    });

    const reversedRow = await prisma.cashTransaction.findUniqueOrThrow({
      where: { id: sharedTx.id },
    });
    expect(reversedRow.status).toBe("REVERSED");

    const recon = await runReconciliationCheck();
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
    expect(recon.summary.cashConservationDiff).toBe("0.0000");

    // 10. Cash Reports verification
    const reports = await getCashReportsForActor(actorFromUser(masterAdmin), {});
    expect(reports.byMethod.some((m) => m.paymentMethod === "CASH")).toBe(true);
    expect(reports.byStatus.some((s) => s.status === "REVERSED")).toBe(true);
  });

  it("handles concurrent Cash writes cleanly and rejects suspended account or invalid inputs safely", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterA = await prisma.user.findUniqueOrThrow({ where: { username: "master_a" } });
    const suffix = Date.now().toString().slice(-6);

    const beforeMasterSummary = await getCashSummaryForActor(actorFromUser(masterA));

    // Fire 4 concurrent parent-child cash postings
    const settled = await Promise.allSettled(
      [1, 2, 3, 4].map((idx) =>
        createCashTransaction(actorFromUser(masterA), TEST_META, {
          perspectiveType: "CASH_PAID",
          counterpartyUserId: masterAdmin.id,
          amount: "250.0000",
          paymentMethod: idx % 2 === 0 ? "BANK_TRANSFER" : "CASH",
          idempotencyKey: `p42-conc-${suffix}-${idx}`,
        })
      )
    );
    expect(settled.every((r) => r.status === "fulfilled")).toBe(true);

    const afterMasterSummary = await getCashSummaryForActor(actorFromUser(masterA));
    expect(
      new Decimal(afterMasterSummary.grossCashPaid)
        .minus(beforeMasterSummary.grossCashPaid)
        .toFixed(4)
    ).toBe("1000.0000");

    // Verify invalid amount rejected cleanly without partial rows
    await expect(
      createCashTransaction(actorFromUser(masterA), TEST_META, {
        perspectiveType: "CASH_PAID",
        counterpartyUserId: masterAdmin.id,
        amount: "-100",
        paymentMethod: "CASH",
        idempotencyKey: `p42-neg-${suffix}`,
      })
    ).rejects.toThrow(FinanceValidationError);

    // Verify suspended account rejection
    await prisma.user.update({ where: { id: masterA.id }, data: { status: "SUSPENDED" } });
    try {
      await expect(
        createCashTransaction(actorFromUser(masterAdmin), TEST_META, {
          perspectiveType: "CASH_RECEIVED",
          counterpartyUserId: masterA.id,
          amount: "100",
          paymentMethod: "CASH",
          idempotencyKey: `p42-susp-${suffix}`,
        })
      ).rejects.toThrow(AccountStatusError);
    } finally {
      await prisma.user.update({ where: { id: masterA.id }, data: { status: "ACTIVE" } });
    }

    const recon = await runReconciliationCheck();
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
  });
});
