import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import type { User, UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resetServerEnvCacheForTests } from "@/lib/env";
import { resetRateLimitForTests } from "@/server/auth/rate-limit";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { createDirectChildUser } from "@/server/rbac/hierarchy";
import {
  executeCoinOperation,
} from "@/server/finance/coin-allocation.service";
import {
  getTransactionDetailForActor,
  postBalancedLedgerTransaction,
  reverseFinancialTransaction,
} from "@/server/finance/ledger.service";
import { getWalletSummaryForActor } from "@/server/finance/wallet.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import {
  AccountStatusError,
  FinanceConflictError,
  FinanceForbiddenError,
  InsufficientBalanceError,
} from "@/server/finance/errors";
import { ensureDevSeedOpeningBalance } from "@/server/finance/seed-opening-balance";

const TEST_META: RequestMeta = {
  ipAddress: "127.0.0.1",
  userAgent: "Vitest-Finance-Integration/1.0",
  requestId: "req-fin-int-001",
};

function actorFromUser(
  user: Pick<
    User,
    "id" | "username" | "email" | "fullName" | "role" | "status" | "parentId"
  > & { preferredLocale?: string }
): AuthenticatedActor {
  return {
    sessionId: "int-sess",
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

describe("Phase 4.0 Integration Tests — PostgreSQL Ledger, Coin Wallet, Allocation Concurrency & Reconciliation", () => {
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

  it("verifies financial_transactions immutability trigger, balanced CHECK constraint & scope CHECK constraint", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running to validate Phase 4.0 triggers and constraints.");
    }

    const master = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    await prisma.$transaction(async (tx) => {
      await ensureDevSeedOpeningBalance(tx, master.id);
    });

    // 1. CHECK constraint rejects unbalanced FinancialTransaction
    await expect(
      prisma.$executeRaw`
        INSERT INTO financial_transactions (
          id, transaction_ref, category, status, total_debit, total_credit, reference_type, reference_id, idempotency_key
        ) VALUES (
          ${randomUUID()}::uuid, ${"TXN-BAD-" + Date.now()}, 'COIN_ALLOCATION', 'POSTED', 100.0000, 99.0000, 'TEST', ${master.id}::uuid, ${"bad-" + randomUUID()}
        )
      `
    ).rejects.toThrow();

    // 2. CHECK constraint rejects SYSTEM_TREASURY row with non-null account_user_id
    await expect(
      prisma.$executeRaw`
        INSERT INTO ledger_entries (
          entry_group_id, account_scope, account_user_id, direction, bucket, category, amount, bucket_balance_after, reference_type, reference_id, idempotency_key
        ) VALUES (
          ${randomUUID()}::uuid, 'SYSTEM_TREASURY', ${master.id}::uuid, 'DEBIT', 'COINS', 'OPENING_BALANCE', 10.0000, 0, 'TEST', ${master.id}::uuid, ${"bad-scope-" + randomUUID()}
        )
      `
    ).rejects.toThrow();

    // 3. Trigger on financial_transactions blocks DELETE and amount UPDATE
    const openingTx = await prisma.financialTransaction.findFirstOrThrow({
      where: { category: "OPENING_BALANCE" },
    });

    await expect(
      prisma.$executeRaw`UPDATE financial_transactions SET total_debit = 999999 WHERE id = ${openingTx.id}::uuid`
    ).rejects.toThrow(/immutable/i);

    await expect(
      prisma.$executeRaw`DELETE FROM financial_transactions WHERE id = ${openingTx.id}::uuid`
    ).rejects.toThrow(/prohibits DELETE/i);
  });

  it("executes 5-level hierarchy Coin Allocations, enforces RBAC/status/balance guards, handles concurrency, reversals & PASS reconciliation", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running to validate Phase 4.0 integration.");
    }

    const master = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const subB = await prisma.user.findUniqueOrThrow({ where: { username: "subadmin_b" } });
    const suffix = Date.now().toString().slice(-6);

    // Create isolated 5-level test chain under masteradmin so assertions are 100% deterministic
    const subA = await createDirectChildUser(
      actorFromUser(master),
      {
        username: `f_sub_${suffix}`,
        fullName: "Finance Test SubAdmin",
        password: "StrongPassword123!",
        role: "SUB_ADMIN" as UserRole,
      },
      TEST_META
    );
    const masterNode = await createDirectChildUser(
      actorFromUser(subA),
      {
        username: `f_mst_${suffix}`,
        fullName: "Finance Test Master",
        password: "StrongPassword123!",
        role: "MASTER" as UserRole,
      },
      TEST_META
    );
    const superNode = await createDirectChildUser(
      actorFromUser(masterNode),
      {
        username: `f_sup_${suffix}`,
        fullName: "Finance Test Super",
        password: "StrongPassword123!",
        role: "SUPER_AGENT" as UserRole,
      },
      TEST_META
    );
    const agentNode = await createDirectChildUser(
      actorFromUser(superNode),
      {
        username: `f_agt_${suffix}`,
        fullName: "Finance Test Agent",
        password: "StrongPassword123!",
        role: "AGENT" as UserRole,
      },
      TEST_META
    );
    const clientNode = await createDirectChildUser(
      actorFromUser(agentNode),
      {
        username: `f_cli_${suffix}`,
        fullName: "Finance Test Client",
        password: "StrongPassword123!",
        role: "CLIENT" as UserRole,
      },
      TEST_META
    );

    // Allocate down the chain: master -> subA (5000) -> masterNode (2000) -> superNode (1500) -> agentNode (1200) -> clientNode (500)
    const alloc1 = await executeCoinOperation(actorFromUser(master), TEST_META, {
      targetUserId: subA.id,
      amount: "5000.0000",
      remarks: "Initial SubAdmin float",
      idempotencyKey: `int-a1-${suffix}`,
    });
    expect(alloc1.statusCode).toBe(201);

    // Idempotency replay returns identical response without double deducting
    const alloc1Replay = await executeCoinOperation(actorFromUser(master), TEST_META, {
      targetUserId: subA.id,
      amount: "5000.0000",
      remarks: "Initial SubAdmin float",
      idempotencyKey: `int-a1-${suffix}`,
    });
    expect(alloc1Replay.replayed).toBe(true);

    // Idempotency key conflict throws 409
    await expect(
      executeCoinOperation(actorFromUser(master), TEST_META, {
        targetUserId: subA.id,
        amount: "9999.0000",
        idempotencyKey: `int-a1-${suffix}`,
      })
    ).rejects.toThrow(FinanceConflictError);

    // Non-direct child (skip-level MASTER_ADMIN -> masterNode) must fail 403
    await expect(
      executeCoinOperation(actorFromUser(master), TEST_META, {
        targetUserId: masterNode.id,
        amount: "100",
        idempotencyKey: `int-skip-${suffix}`,
      })
    ).rejects.toThrow(FinanceForbiddenError);

    // Cross-branch SubAdmin B attempting to inspect or allocate to f_mst must fail
    await expect(
      getWalletSummaryForActor(actorFromUser(subB), masterNode.id)
    ).rejects.toThrow(FinanceForbiddenError);

    await executeCoinOperation(actorFromUser(subA), TEST_META, {
      targetUserId: masterNode.id,
      amount: "2000",
      idempotencyKey: `int-a2-${suffix}`,
    });
    await executeCoinOperation(actorFromUser(masterNode), TEST_META, {
      targetUserId: superNode.id,
      amount: "1500",
      idempotencyKey: `int-a3-${suffix}`,
    });
    await executeCoinOperation(actorFromUser(superNode), TEST_META, {
      targetUserId: agentNode.id,
      amount: "1200",
      idempotencyKey: `int-a4-${suffix}`,
    });
    const clientAlloc = await executeCoinOperation(actorFromUser(agentNode), TEST_META, {
      targetUserId: clientNode.id,
      amount: "500.25",
      idempotencyKey: `int-a5-${suffix}`,
    });

    // Verify client received WALLET balance & agent remaining COINS
    const clientWallet = await getWalletSummaryForActor(actorFromUser(clientNode));
    expect(clientWallet.bucket).toBe("WALLET");
    expect(clientWallet.availableBalance).toBe("500.2500");
    expect(clientWallet.isBalanced).toBe(true);

    // Suspended client cannot receive coins
    await prisma.user.update({ where: { id: clientNode.id }, data: { status: "SUSPENDED" } });
    await expect(
      executeCoinOperation(actorFromUser(agentNode), TEST_META, {
        targetUserId: clientNode.id,
        amount: "10",
        idempotencyKey: `int-susp-${suffix}`,
      })
    ).rejects.toThrow(AccountStatusError);
    await prisma.user.update({ where: { id: clientNode.id }, data: { status: "ACTIVE" } });

    // Concurrency test: Agent currently has 699.7500 coins; launch 4 parallel allocations of 300.0000 -> at most 2 succeed
    const concurrentResults = await Promise.allSettled(
      [1, 2, 3, 4].map((idx) =>
        executeCoinOperation(actorFromUser(agentNode), TEST_META, {
          targetUserId: clientNode.id,
          amount: "300",
          idempotencyKey: `int-conc-${suffix}-${idx}`,
        })
      )
    );
    const succeeded = concurrentResults.filter((r) => r.status === "fulfilled");
    const failed = concurrentResults.filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(2);
    expect(failed).toHaveLength(2);
    failed.forEach((f) => {
      expect(f.reason).toBeInstanceOf(InsufficientBalanceError);
    });

    const agentWalletAfterConc = await getWalletSummaryForActor(actorFromUser(agentNode));
    expect(agentWalletAfterConc.availableBalance).toBe("99.7500");
    expect(agentWalletAfterConc.isBalanced).toBe(true);

    // Insufficient balance check leaves state clean
    await expect(
      executeCoinOperation(actorFromUser(agentNode), TEST_META, {
        targetUserId: clientNode.id,
        amount: "500",
        idempotencyKey: `int-insuff-${suffix}`,
      })
    ).rejects.toThrow(InsufficientBalanceError);

    // Reverse client's initial 500.25 allocation as MASTER_ADMIN (succeeds, client still has 600 from concurrency)
    const txId = (clientAlloc.body.allocation as { transactionId: string }).transactionId;
    const rev = await reverseFinancialTransaction(actorFromUser(master), TEST_META, {
      transactionId: txId,
      reason: "Test accurate reversal of initial client allocation",
      idempotencyKey: `int-rev-${suffix}`,
    });
    expect(rev.statusCode).toBe(201);

    // Duplicate reversal must fail 409
    await expect(
      reverseFinancialTransaction(actorFromUser(master), TEST_META, {
        transactionId: txId,
        reason: "Duplicate reversal attempt",
        idempotencyKey: `int-rev-dup-${suffix}`,
      })
    ).rejects.toThrow(FinanceConflictError);

    // Transaction detail privacy: clientNode can view their allocation receipt, subB cannot (403)
    const detailForClient = await getTransactionDetailForActor(actorFromUser(clientNode), txId);
    expect(detailForClient.transaction.status).toBe("REVERSED");
    const maskedUplineLeg = detailForClient.transaction.ledgerEntries.find(
      (e) => e.accountUser?.id === agentNode.id
    );
    expect(maskedUplineLeg?.isBalanceMasked).toBe(true);
    expect(maskedUplineLeg?.bucketBalanceAfter).toBeNull();

    await expect(getTransactionDetailForActor(actorFromUser(subB), txId)).rejects.toThrow(
      FinanceForbiddenError
    );

    // Atomic ledger posting helper cannot persist imbalanced transactions
    await expect(
      prisma.$transaction(async (tx) => {
        await postBalancedLedgerTransaction(tx, {
          category: "COIN_ALLOCATION",
          referenceType: "TEST",
          referenceId: master.id,
          idempotencyKey: `imbal-${randomUUID()}`,
          createdBy: master.id,
          lines: [
            {
              accountScope: "USER",
              accountUserId: master.id,
              direction: "DEBIT",
              bucket: "COINS",
              amount: new Decimal("10"),
              bucketBalanceAfter: new Decimal("10"),
            },
            {
              accountScope: "USER",
              accountUserId: subA.id,
              direction: "CREDIT",
              bucket: "COINS",
              amount: new Decimal("11"),
              bucketBalanceAfter: new Decimal("11"),
            },
          ],
        });
      })
    ).rejects.toThrow();

    // Run full system reconciliation and assert PASS with 0 discrepancies
    const recon = await runReconciliationCheck({ persistRun: true });
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
    expect(recon.summary.treasuryNetIssued).toBe(recon.summary.totalUserHoldings);
  });
});
