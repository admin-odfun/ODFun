import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import type { User, UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resetServerEnvCacheForTests } from "@/lib/env";
import { resetRateLimitForTests } from "@/server/auth/rate-limit";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import { verifyPasswordArgon2id } from "@/server/auth/password";
import { completePasswordReset } from "@/server/auth/password-reset";
import { createAuthSession, getAuthenticatedActorFromToken } from "@/server/auth/session";
import { createDirectChildUser, HierarchyForbiddenError, updateDescendantStatus } from "@/server/rbac/hierarchy";
import { executeCoinSupply, listCoinSupplyHistory } from "@/server/finance/coin-supply.service";
import { executeCoinOperation } from "@/server/finance/coin-allocation.service";
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";
import { getWalletSummaryForActor } from "@/server/finance/wallet.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import {
  FinanceConflictError,
  FinanceForbiddenError,
  FinanceValidationError,
} from "@/server/finance/errors";

const TEST_META: RequestMeta = {
  ipAddress: "127.0.0.1",
  userAgent: "Vitest-Phase41-Integration/1.0",
  requestId: "req-p41-int-001",
};

function actorFromUser(
  user: Pick<User, "id" | "username" | "email" | "fullName" | "role" | "status" | "parentId"> & {
    preferredLocale?: string;
  }
): AuthenticatedActor {
  return {
    sessionId: "p41-int-sess",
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

describe("Phase 4.1 Integration Tests — Coin Supply, Reconciliation & Hierarchical Provisioning", () => {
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

  it("allows exclusive MASTER_ADMIN manual Coin Supply, handles concurrency/idempotency/reversals, and reconciles cleanly", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const master = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const subA = await prisma.user.findUniqueOrThrow({ where: { username: "subadmin_a" } });
    const playerA = await prisma.user.findUniqueOrThrow({ where: { username: "player_a" } });
    const suffix = Date.now().toString().slice(-6);

    const beforeWallet = await getWalletSummaryForActor(actorFromUser(master));
    const beforeBal = new Decimal(beforeWallet.availableBalance);
    const beforeSupplied = new Decimal(beforeWallet.coinsSupplied);

    // Non-MASTER_ADMIN rejected
    await expect(
      executeCoinSupply(actorFromUser(subA), TEST_META, {
        amount: "5000",
        idempotencyKey: `p41-unauth-${suffix}`,
      })
    ).rejects.toThrow(FinanceForbiddenError);
    await expect(
      executeCoinSupply(actorFromUser(playerA), TEST_META, {
        amount: "5000",
        idempotencyKey: `p41-cli-${suffix}`,
      })
    ).rejects.toThrow(FinanceForbiddenError);

    // Zero / negative rejected
    await expect(
      executeCoinSupply(actorFromUser(master), TEST_META, {
        amount: "0",
        idempotencyKey: `p41-zero-${suffix}`,
      })
    ).rejects.toThrow(FinanceValidationError);

    // Valid Coin Supply
    const res1 = await executeCoinSupply(actorFromUser(master), TEST_META, {
      amount: "12500.50",
      reason: `Phase 4.1 reserve ${suffix}`,
      idempotencyKey: `p41-sup-1-${suffix}`,
    });
    expect(res1.statusCode).toBe(201);
    const supplyInfo = res1.body.supply as { transactionId: string; transactionRef: string; balanceAfter: string };
    expect(supplyInfo.transactionRef).toMatch(/^TXN-SUP-/);
    expect(supplyInfo.balanceAfter).toBe(beforeBal.plus("12500.5000").toFixed(4));

    // Idempotent replay does NOT duplicate coins
    const resReplay = await executeCoinSupply(actorFromUser(master), TEST_META, {
      amount: "12500.50",
      reason: `Phase 4.1 reserve ${suffix}`,
      idempotencyKey: `p41-sup-1-${suffix}`,
    });
    expect(resReplay.replayed).toBe(true);

    // Conflicting idempotency throws 409
    await expect(
      executeCoinSupply(actorFromUser(master), TEST_META, {
        amount: "999.00",
        reason: `Phase 4.1 reserve ${suffix}`,
        idempotencyKey: `p41-sup-1-${suffix}`,
      })
    ).rejects.toThrow(FinanceConflictError);

    // Concurrency test: 4 parallel Coin Supply calls (+250 each = +1000 total)
    const conc = await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        executeCoinSupply(actorFromUser(master), TEST_META, {
          amount: "250.0000",
          reason: `Concurrent ${suffix}-${idx}`,
          idempotencyKey: `p41-conc-${suffix}-${idx}`,
        })
      )
    );
    expect(conc).toHaveLength(4);

    // Master Admin allocates newly supplied coins down to subA cleanly
    const allocRes = await executeCoinOperation(actorFromUser(master), TEST_META, {
      targetUserId: subA.id,
      amount: "250",
      remarks: "Allocated from supplied liquidity",
      idempotencyKey: `p41-alloc-${suffix}`,
    });
    expect(allocRes.statusCode).toBe(201);

    // Reversal of one concurrent Coin Supply entry (250) adjusts treasury + wallet accurately
    const concTxId = (conc[0].body.supply as { transactionId: string }).transactionId;
    const rev = await reverseFinancialTransaction(actorFromUser(master), TEST_META, {
      transactionId: concTxId,
      reason: "Test compensating Coin Supply reversal",
      idempotencyKey: `p41-rev-${suffix}`,
    });
    expect(rev.statusCode).toBe(201);

    const afterWallet = await getWalletSummaryForActor(actorFromUser(master));
    // Expected: before + 12500.5 + 1000 - 250 (alloc) - 250 (rev) = before + 13000.5
    expect(afterWallet.availableBalance).toBe(beforeBal.plus("13000.5000").toFixed(4));
    expect(afterWallet.coinsSupplied).toBe(beforeSupplied.plus("13500.5000").toFixed(4));
    expect(afterWallet.isBalanced).toBe(true);

    // History lists TXN-SUP entries cleanly & audit log recorded
    const history = await listCoinSupplyHistory(actorFromUser(master), { search: suffix });
    expect(history.items.length).toBeGreaterThanOrEqual(5);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "COIN_SUPPLY_CREDITED", targetId: supplyInfo.transactionId },
    });
    expect(audit).not.toBeNull();

    // Reconciliation must PASS with 0 discrepancies
    const recon = await runReconciliationCheck({ persistRun: true });
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
    expect(recon.summary.treasuryNetIssued).toBe(recon.summary.totalUserHoldings);
  });

  it("creates full 5-tier user chain with Argon2id hashes, enforces RBAC/duplicate rules, suspends sessions & completes reset", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const master = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const subB = await prisma.user.findUniqueOrThrow({ where: { username: "subadmin_b" } });
    const suffix = Date.now().toString().slice(-6);
    const initialPwd = "InitUserPass123!";

    const sub = await createDirectChildUser(
      actorFromUser(master),
      {
        username: `u41_sub_${suffix}`,
        fullName: "U41 SubAdmin",
        password: initialPwd,
        role: "SUB_ADMIN" as UserRole,
        mustChangePassword: true,
      },
      TEST_META
    );
    const mst = await createDirectChildUser(
      actorFromUser(sub),
      { username: `u41_mst_${suffix}`, fullName: "U41 Master", password: initialPwd, role: "MASTER" },
      TEST_META
    );
    const sup = await createDirectChildUser(
      actorFromUser(mst),
      { username: `u41_sup_${suffix}`, fullName: "U41 SuperAgent", password: initialPwd, role: "SUPER_AGENT" },
      TEST_META
    );
    const agt = await createDirectChildUser(
      actorFromUser(sup),
      { username: `u41_agt_${suffix}`, fullName: "U41 Agent", password: initialPwd, role: "AGENT" },
      TEST_META
    );
    const cli = await createDirectChildUser(
      actorFromUser(agt),
      { username: `u41_cli_${suffix}`, fullName: "U41 Client", password: initialPwd, role: "CLIENT" },
      TEST_META
    );

    // Client cannot create accounts
    await expect(
      createDirectChildUser(
        actorFromUser(cli),
        { username: `bad_cli_${suffix}`, fullName: "Bad", password: initialPwd, role: "CLIENT" },
        TEST_META
      )
    ).rejects.toThrow(HierarchyForbiddenError);

    // Skip-level rejected
    await expect(
      createDirectChildUser(
        actorFromUser(master),
        { username: `bad_skip_${suffix}`, fullName: "Skip", password: initialPwd, role: "AGENT" },
        TEST_META
      )
    ).rejects.toThrow(HierarchyForbiddenError);

    // Duplicate username rejected (P2002)
    await expect(
      createDirectChildUser(
        actorFromUser(master),
        { username: `u41_sub_${suffix}`, fullName: "Dup", password: initialPwd, role: "SUB_ADMIN" },
        TEST_META
      )
    ).rejects.toMatchObject({ code: "P2002" });

    // Stored credential is Argon2id hash (never plaintext) & respects mustChangePassword
    const cred = await prisma.userCredential.findUniqueOrThrow({ where: { userId: sub.id } });
    expect(cred.passwordHash).not.toBe(initialPwd);
    expect(cred.passwordHash.startsWith("$argon2id$")).toBe(true);
    expect(verifyPasswordArgon2id(initialPwd, cred.passwordHash)).toBe(true);
    expect(cred.mustChangePassword).toBe(true);

    // Cross-branch status mutation blocked
    await expect(
      updateDescendantStatus(actorFromUser(subB), mst.id, "SUSPENDED", TEST_META)
    ).rejects.toThrow(HierarchyForbiddenError);

    // Password reset completes & revokes old sessions; suspended user session revoked
    const sess = await createAuthSession({ id: mst.id }, TEST_META);
    expect(await getAuthenticatedActorFromToken(sess.rawToken)).not.toBeNull();

    const { createPasswordResetRequest } = await import("@/server/auth/password-reset");
    const reqReset = await createPasswordResetRequest(mst.username, TEST_META);
    expect(reqReset.tokenCreated).toBe(true);
    const done = await completePasswordReset(reqReset.rawToken!, "ResetStrongPass123!", TEST_META);
    expect(done.success).toBe(true);
    expect(await getAuthenticatedActorFromToken(sess.rawToken)).toBeNull();

    await updateDescendantStatus(actorFromUser(sub), mst.id, "SUSPENDED", TEST_META);
    const mstRow = await prisma.user.findUniqueOrThrow({ where: { id: mst.id } });
    expect(mstRow.status).toBe("SUSPENDED");
  });
});
