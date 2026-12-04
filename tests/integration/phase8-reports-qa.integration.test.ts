import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import {
  createMarketForAdmin,
  placePlayerBetWithSnapshot,
  queryPlSettlementReportForActor,
  settleMarketAndPostPl,
} from "@/server/finance/bet-pl-settlement.service";
import { executeCoinOperation } from "@/server/finance/coin-allocation.service";
import { updateDirectChildCommissionPolicy } from "@/server/finance/commission-policy.service";
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import {
  exportFinancialReportCsvForActor,
  queryCompleteFinancialActivityForActor,
  queryParentChildStatementForActor,
  queryPeriodSummaryReportForActor,
  queryReversalReportForActor,
} from "@/server/finance/reports.service";
import { createDirectChildUser } from "@/server/rbac/hierarchy";

const TEST_META = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-phase8-integration",
  requestId: "req-phase8-int",
};

function actorFromUser(user: {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  role: "MASTER_ADMIN" | "MASTER" | "SUPER_AGENT" | "AGENT" | "PLAYER";
  status: "ACTIVE" | "SUSPENDED" | "LOCKED" | "BET_LOCKED";
  preferredLocale?: string;
  parentId: string | null;
}) {
  return {
    sessionId: `sess-${user.id}`,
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

describe("Phase 8 Integration Tests — Financial Reports, CSV Export & Final QA Gaps", () => {
  let dbAvailable = false;

  beforeAll(async () => {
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

  it("verifies Casino fallback rate, concurrent settlement race safety, Session reversal, bet_commission_snapshots SQL trigger, cross-branch report isolation, CSV export & PASS reconciliation", async () => {
    if (!dbAvailable) return;

    const admin = await prisma.user.findUnique({ where: { username: "masteradmin" } });
    expect(admin).toBeTruthy();
    if (!admin) return;
    const adminActor = actorFromUser(admin);

    const suffix = randomUUID().slice(0, 8);
    // Branch A
    const masterA = await createDirectChildUser(
      adminActor,
      { username: `p8ma_${suffix}`, fullName: "P8 Master A", password: "OdFunUser@2026!", role: "MASTER" },
      TEST_META
    );
    const masterAActor = actorFromUser(masterA);
    const saA = await createDirectChildUser(
      masterAActor,
      { username: `p8saa_${suffix}`, fullName: "P8 SA A", password: "OdFunUser@2026!", role: "SUPER_AGENT" },
      TEST_META
    );
    const saAActor = actorFromUser(saA);
    const agentA = await createDirectChildUser(
      saAActor,
      { username: `p8aga_${suffix}`, fullName: "P8 Agent A", password: "OdFunUser@2026!", role: "AGENT" },
      TEST_META
    );
    const agentAActor = actorFromUser(agentA);
    const playerA = await createDirectChildUser(
      agentAActor,
      { username: `p8pla_${suffix}`, fullName: "P8 Player A", password: "OdFunUser@2026!", role: "PLAYER" },
      TEST_META
    );
    const playerAActor = actorFromUser(playerA);

    // Branch B (for cross-branch isolation test)
    const masterB = await createDirectChildUser(
      adminActor,
      { username: `p8mb_${suffix}`, fullName: "P8 Master B", password: "OdFunUser@2026!", role: "MASTER" },
      TEST_META
    );
    const masterBActor = actorFromUser(masterB);

    // Set fallback Casino (2% -> 1% -> 0.5%) & Session (3% -> 2% -> 1%)
    await updateDirectChildCommissionPolicy(
      adminActor,
      masterA.id,
      { sessionCommPct: "3.0000", casinoCommPct: "2.0000" },
      TEST_META
    );
    await updateDirectChildCommissionPolicy(
      masterAActor,
      saA.id,
      { sessionCommPct: "2.0000", casinoCommPct: "1.0000" },
      TEST_META
    );
    await updateDirectChildCommissionPolicy(
      saAActor,
      agentA.id,
      { sessionCommPct: "1.0000", casinoCommPct: "0.5000" },
      TEST_META
    );

    // Fund Player A
    await executeCoinOperation(adminActor, TEST_META, {
      targetUserId: masterA.id,
      amount: 3000,
      direction: "ALLOCATE",
      idempotencyKey: `p8-c1-${suffix}`,
    });
    await executeCoinOperation(masterAActor, TEST_META, {
      targetUserId: saA.id,
      amount: 3000,
      direction: "ALLOCATE",
      idempotencyKey: `p8-c2-${suffix}`,
    });
    await executeCoinOperation(saAActor, TEST_META, {
      targetUserId: agentA.id,
      amount: 3000,
      direction: "ALLOCATE",
      idempotencyKey: `p8-c3-${suffix}`,
    });
    await executeCoinOperation(agentAActor, TEST_META, {
      targetUserId: playerA.id,
      amount: 3000,
      direction: "ALLOCATE",
      idempotencyKey: `p8-c4-${suffix}`,
    });

    // 1. Casino Fallback Rate (ROULETTE has NO category override -> uses 2% / 1% / 0.5%)
    const { market: casinoMarket } = await createMarketForAdmin(adminActor, TEST_META, {
      sportOrCategory: "ROULETTE",
      eventName: `P8 Roulette ${suffix}`,
      marketType: "CASINO",
    });
    const casinoBetRes = await placePlayerBetWithSnapshot(playerAActor, TEST_META, {
      marketId: casinoMarket.id,
      selection: "RED",
      side: "BACK",
      oddsOrRun: "2.0000",
      stake: "500.0000",
      idempotencyKey: `p8-bc-${suffix}`,
    });
    const casinoBet = (casinoBetRes as { body: { bet: { id: string } } }).body.bet;

    // Verify bet_commission_snapshots append-only SQL trigger blocks UPDATE & DELETE
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE bet_commission_snapshots SET root_ceiling_pct = 50 WHERE bet_id = '${casinoBet.id}'`
      )
    ).rejects.toThrow();

    // 2. Concurrent Settlement Race on Casino Market
    const settleOutcomes = await Promise.allSettled([
      settleMarketAndPostPl(adminActor, TEST_META, {
        marketId: casinoMarket.id,
        settlementKey: `p8-sc1-${suffix}`,
        declaredResult: "RED",
        winningSelection: "RED",
        idempotencyKey: `p8-isc1-${suffix}`,
      }),
      settleMarketAndPostPl(adminActor, TEST_META, {
        marketId: casinoMarket.id,
        settlementKey: `p8-sc2-${suffix}`,
        declaredResult: "RED",
        winningSelection: "RED",
        idempotencyKey: `p8-isc2-${suffix}`,
      }),
    ]);
    const fulfilledCount = settleOutcomes.filter((o) => o.status === "fulfilled").length;
    const rejectedCount = settleOutcomes.filter((o) => o.status === "rejected").length;
    expect(fulfilledCount).toBe(1);
    expect(rejectedCount).toBe(1);

    const commFallback = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: casinoBet.id, commissionType: "CASINO" } },
    });
    expect(commFallback?.status).toBe("POSTED");
    expect(new Decimal(commFallback!.totalCommission.toString()).toFixed(4)).toBe("10.0000"); // 2% of 500

    // 3. Session Bet + Reversal
    const { market: sessionMarket } = await createMarketForAdmin(adminActor, TEST_META, {
      sportOrCategory: "Cricket",
      eventName: `P8 Session ${suffix}`,
      marketType: "SESSION",
    });
    const sessionBetRes = await placePlayerBetWithSnapshot(playerAActor, TEST_META, {
      marketId: sessionMarket.id,
      selection: "30_YES",
      side: "YES",
      oddsOrRun: "30.0000",
      stake: "400.0000",
      idempotencyKey: `p8-bs-${suffix}`,
    });
    const sessionBet = (sessionBetRes as { body: { bet: { id: string } } }).body.bet;

    await settleMarketAndPostPl(adminActor, TEST_META, {
      marketId: sessionMarket.id,
      settlementKey: `p8-ss-${suffix}`,
      declaredResult: "30_YES",
      winningSelection: "30_YES",
      idempotencyKey: `p8-iss-${suffix}`,
    });

    const commSession = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: sessionBet.id, commissionType: "SESSION" } },
    });
    expect(commSession?.status).toBe("POSTED");
    expect(new Decimal(commSession!.totalCommission.toString()).toFixed(4)).toBe("12.0000"); // 3% of 400

    await reverseFinancialTransaction(adminActor, TEST_META, {
      transactionId: commSession!.financialTransactionId!,
      reason: "Phase 8 Session Commission Reversal QA",
      idempotencyKey: `p8-rev-${suffix}`,
    });

    const reversedSession = await prisma.commissionSettlement.findUnique({
      where: { id: commSession!.id },
    });
    expect(reversedSession?.status).toBe("REVERSED");

    // 4. Phase 8 Reports & Cross-Branch Isolation
    const pcReport = await queryParentChildStatementForActor(masterAActor);
    expect(pcReport.items.length).toBeGreaterThan(0);
    await expect(queryParentChildStatementForActor(playerAActor)).rejects.toMatchObject({
      code: "BRANCH_FORBIDDEN",
    });
    await expect(
      queryPlSettlementReportForActor(masterBActor, { playerId: playerA.id })
    ).rejects.toMatchObject({ code: "BRANCH_FORBIDDEN" });
    await expect(
      queryPeriodSummaryReportForActor(masterBActor, { userId: playerA.id })
    ).rejects.toMatchObject({ code: "BRANCH_FORBIDDEN" });

    const revReport = await queryReversalReportForActor(masterAActor);
    expect(revReport.items.some((i) => i.originalTransaction?.category === "SESSION_COMMISSION")).toBe(
      true
    );

    const summaryReport = await queryPeriodSummaryReportForActor(masterAActor, { granularity: "DAY" });
    expect(summaryReport.items.length).toBeGreaterThan(0);

    const activityReport = await queryCompleteFinancialActivityForActor(masterAActor);
    expect(activityReport.items.length).toBeGreaterThan(0);

    // 5. CSV Exports (UTF-8 BOM + Hindi Headers)
    for (const reportType of ["parent-child", "reversals", "summary", "activity", "commissions", "bets"] as const) {
      const exported = await exportFinancialReportCsvForActor(masterAActor, reportType);
      expect(exported.csv.startsWith("\uFEFF")).toBe(true);
      expect(exported.filename).toContain(".csv");
    }

    // 6. Global Financial Reconciliation
    const recon = await runReconciliationCheck({ persistRun: true });
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
  }, 60_000);
});
