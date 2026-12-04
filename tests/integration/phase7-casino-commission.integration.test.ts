import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Decimal } from "@/lib/decimal";
import { prisma } from "@/lib/prisma";
import {
  createMarketForAdmin,
  placePlayerBetWithSnapshot,
  settleMarketAndPostPl,
} from "@/server/finance/bet-pl-settlement.service";
import { executeCoinOperation } from "@/server/finance/coin-allocation.service";
import {
  updateDirectChildCasinoCategoryPolicy,
  updateDirectChildCommissionPolicy,
} from "@/server/finance/commission-policy.service";
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import { createDirectChildUser } from "@/server/rbac/hierarchy";

const TEST_META = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-phase7-integration",
  requestId: "req-phase7-int",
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

describe("Phase 7 Integration Tests — Casino Commission (Turnover Basis, Category Overrides, Snapshots, Reversal & Reconciliation)", () => {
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

  it("enforces category-specific Casino pool caps, OPTION A placement snapshots, WIN+LOST turnover commission, reversal, and PASS reconciliation", async () => {
    if (!dbAvailable) return;

    const admin = await prisma.user.findUnique({ where: { username: "masteradmin" } });
    expect(admin).toBeTruthy();
    if (!admin) return;
    const adminActor = actorFromUser(admin);

    const suffix = randomUUID().slice(0, 8);
    const master = await createDirectChildUser(
      adminActor,
      { username: `p7m_${suffix}`, fullName: "Phase7 Master", password: "OdFunUser@2026!", role: "MASTER" },
      TEST_META
    );
    const masterActor = actorFromUser(master);

    const sa = await createDirectChildUser(
      masterActor,
      { username: `p7sa_${suffix}`, fullName: "Phase7 SA", password: "OdFunUser@2026!", role: "SUPER_AGENT" },
      TEST_META
    );
    const saActor = actorFromUser(sa);

    const agent = await createDirectChildUser(
      saActor,
      { username: `p7ag_${suffix}`, fullName: "Phase7 Agent", password: "OdFunUser@2026!", role: "AGENT" },
      TEST_META
    );
    const agentActor = actorFromUser(agent);

    const player = await createDirectChildUser(
      agentActor,
      { username: `p7pl_${suffix}`, fullName: "Phase7 Player", password: "OdFunUser@2026!", role: "PLAYER" },
      TEST_META
    );
    const playerActor = actorFromUser(player);

    // Default Casino Commission: 1% -> 0.5% -> 0.25%
    await updateDirectChildCommissionPolicy(adminActor, master.id, { casinoCommPct: "1.0000" }, TEST_META);
    await updateDirectChildCommissionPolicy(masterActor, sa.id, { casinoCommPct: "0.5000" }, TEST_META);
    await updateDirectChildCommissionPolicy(saActor, agent.id, { casinoCommPct: "0.2500" }, TEST_META);

    // Category-specific override for LIVE_CASINO: 4% -> 2.5% -> 1%
    await updateDirectChildCasinoCategoryPolicy(
      adminActor,
      master.id,
      { gameCategory: "LIVE_CASINO", providerCode: "EVOLUTION", casinoCommPct: "4.0000" },
      TEST_META
    );
    await updateDirectChildCasinoCategoryPolicy(
      masterActor,
      sa.id,
      { gameCategory: "LIVE_CASINO", providerCode: "EVOLUTION", casinoCommPct: "2.5000" },
      TEST_META
    );
    await updateDirectChildCasinoCategoryPolicy(
      saActor,
      agent.id,
      { gameCategory: "LIVE_CASINO", providerCode: "EVOLUTION", casinoCommPct: "1.0000" },
      TEST_META
    );

    // Pool cap guard on LIVE_CASINO
    await expect(
      updateDirectChildCasinoCategoryPolicy(
        saActor,
        agent.id,
        { gameCategory: "LIVE_CASINO", casinoCommPct: "3.0000" },
        TEST_META
      )
    ).rejects.toMatchObject({ code: "COMMISSION_CAP_EXCEEDED" });

    // Fund player wallet
    await executeCoinOperation(
      adminActor,
      TEST_META,
      { targetUserId: master.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p7-c1-${suffix}` }
    );
    await executeCoinOperation(
      masterActor,
      TEST_META,
      { targetUserId: sa.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p7-c2-${suffix}` }
    );
    await executeCoinOperation(
      saActor,
      TEST_META,
      { targetUserId: agent.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p7-c3-${suffix}` }
    );
    await executeCoinOperation(
      agentActor,
      TEST_META,
      { targetUserId: player.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p7-c4-${suffix}` }
    );

    const { market: casinoMarket } = await createMarketForAdmin(
      adminActor,
      TEST_META,
      { sportOrCategory: "LIVE_CASINO", eventName: `P7 Live Casino ${suffix}`, marketType: "CASINO" }
    );

    const winBetRes = await placePlayerBetWithSnapshot(
      playerActor,
      TEST_META,
      {
        marketId: casinoMarket.id,
        selection: "PLAYER_A",
        side: "BACK",
        oddsOrRun: "2.0000",
        stake: "500.0000",
        idempotencyKey: `p7-b1-${suffix}`,
      }
    );
    const winBet = (winBetRes as { body: { bet: { id: string } } }).body.bet;

    const loseBetRes = await placePlayerBetWithSnapshot(
      playerActor,
      TEST_META,
      {
        marketId: casinoMarket.id,
        selection: "PLAYER_B",
        side: "BACK",
        oddsOrRun: "2.0000",
        stake: "1000.0000",
        idempotencyKey: `p7-b2-${suffix}`,
      }
    );
    const loseBet = (loseBetRes as { body: { bet: { id: string } } }).body.bet;

    // Mid-bet change to LIVE_CASINO category rate must NOT affect open bets (OPTION A)
    await updateDirectChildCasinoCategoryPolicy(
      saActor,
      agent.id,
      { gameCategory: "LIVE_CASINO", casinoCommPct: "0.1000" },
      TEST_META
    );

    await settleMarketAndPostPl(
      adminActor,
      TEST_META,
      {
        marketId: casinoMarket.id,
        settlementKey: `p7-settle-${suffix}`,
        declaredResult: "PLAYER_A",
        winningSelection: "PLAYER_A",
        idempotencyKey: `p7-sc-${suffix}`,
      }
    );

    // Both WON and LOST generate Casino Commission on Stake using 4% / 2.5% / 1%
    const commWin = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: winBet.id, commissionType: "CASINO" } },
      include: { distributions: true },
    });
    expect(commWin?.status).toBe("POSTED");
    expect(new Decimal(commWin!.basisAmount.toString()).toFixed(4)).toBe("500.0000");
    expect(new Decimal(commWin!.totalCommission.toString()).toFixed(4)).toBe("20.0000"); // 4% of 500
    const agentWinDist = commWin!.distributions.find((d) => d.beneficiaryUserId === agent.id);
    expect(new Decimal(agentWinDist!.commissionAmount.toString()).toFixed(4)).toBe("5.0000"); // 1% of 500

    const commLose = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: loseBet.id, commissionType: "CASINO" } },
    });
    expect(commLose?.status).toBe("POSTED");
    expect(new Decimal(commLose!.basisAmount.toString()).toFixed(4)).toBe("1000.0000");
    expect(new Decimal(commLose!.totalCommission.toString()).toFixed(4)).toBe("40.0000"); // 4% of 1000

    // Reversal of Casino Commission transaction
    await reverseFinancialTransaction(adminActor, TEST_META, {
      transactionId: commLose!.financialTransactionId!,
      reason: "Phase 7 Casino Reversal Test",
      idempotencyKey: `p7-rev-${suffix}`,
    });
    const reversed = await prisma.commissionSettlement.findUnique({ where: { id: commLose!.id } });
    expect(reversed?.status).toBe("REVERSED");

    // Global reconciliation PASS
    const recon = await runReconciliationCheck({ persistRun: true });
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
  }, 60_000);
});
