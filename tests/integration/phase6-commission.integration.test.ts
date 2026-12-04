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
import { updateDirectChildCommissionPolicy } from "@/server/finance/commission-policy.service";
import { queryCommissionStatementsForActor } from "@/server/finance/commission.service";
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";
import { updateDirectChildPlShare } from "@/server/finance/pl-share.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import { createDirectChildUser } from "@/server/rbac/hierarchy";

const TEST_META = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-phase6-integration",
  requestId: "req-phase6-int",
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

describe("Phase 6 Integration Tests — Match & Session Commission Engine, Snapshots, Reversal & Reconciliation", () => {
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

  it("enforces cumulative downline pool caps, OPTION A placement snapshots, Match loss-only & Session win+loss commission, reversal, and PASS reconciliation", async () => {
    if (!dbAvailable) return;

    const admin = await prisma.user.findUnique({ where: { username: "masteradmin" } });
    expect(admin).toBeTruthy();
    if (!admin) return;
    const adminActor = actorFromUser(admin);

    const suffix = randomUUID().slice(0, 8);
    const master = await createDirectChildUser(
      adminActor,
      {
        username: `p6m_${suffix}`,
        fullName: "Phase6 Master",
        password: "OdFunUser@2026!",
        role: "MASTER",
      },
      TEST_META
    );
    const masterActor = actorFromUser(master);

    const sa = await createDirectChildUser(
      masterActor,
      {
        username: `p6sa_${suffix}`,
        fullName: "Phase6 Super Agent",
        password: "OdFunUser@2026!",
        role: "SUPER_AGENT",
      },
      TEST_META
    );
    const saActor = actorFromUser(sa);

    const agent = await createDirectChildUser(
      saActor,
      {
        username: `p6ag_${suffix}`,
        fullName: "Phase6 Agent",
        password: "OdFunUser@2026!",
        role: "AGENT",
      },
      TEST_META
    );
    const agentActor = actorFromUser(agent);

    const player = await createDirectChildUser(
      agentActor,
      {
        username: `p6pl_${suffix}`,
        fullName: "Phase6 Player",
        password: "OdFunUser@2026!",
        role: "PLAYER",
      },
      TEST_META
    );
    const playerActor = actorFromUser(player);

    // Separate P&L % (1/0.5/0.25) vs Commission % (Match: 3/2/1, Session: 2/1.5/0.5)
    await updateDirectChildPlShare(adminActor, master.id, { plSharePct: "1.0000" }, TEST_META);
    await updateDirectChildPlShare(masterActor, sa.id, { plSharePct: "0.5000" }, TEST_META);
    await updateDirectChildPlShare(saActor, agent.id, { plSharePct: "0.2500" }, TEST_META);

    await updateDirectChildCommissionPolicy(
      adminActor,
      master.id,
      { matchCommPct: "3.0000", sessionCommPct: "2.0000" },
      TEST_META
    );
    await updateDirectChildCommissionPolicy(
      masterActor,
      sa.id,
      { matchCommPct: "2.0000", sessionCommPct: "1.5000" },
      TEST_META
    );
    await updateDirectChildCommissionPolicy(
      saActor,
      agent.id,
      { matchCommPct: "1.0000", sessionCommPct: "0.5000" },
      TEST_META
    );

    // Cumulative pool cap check: MASTER has 2% Match, SA already has 2%, trying to set another child or exceed fails
    await expect(
      updateDirectChildCommissionPolicy(saActor, agent.id, { matchCommPct: "2.5000" }, TEST_META)
    ).rejects.toMatchObject({ code: "COMMISSION_CAP_EXCEEDED" });

    // PLAYER commission forbidden
    await expect(
      queryCommissionStatementsForActor(playerActor)
    ).rejects.toMatchObject({ code: "COMMISSION_FORBIDDEN" });

    // Fund player wallet via coin allocation chain
    await executeCoinOperation(
      adminActor,
      TEST_META,
      { targetUserId: master.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p6-c1-${suffix}` }
    );
    await executeCoinOperation(
      masterActor,
      TEST_META,
      { targetUserId: sa.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p6-c2-${suffix}` }
    );
    await executeCoinOperation(
      saActor,
      TEST_META,
      { targetUserId: agent.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p6-c3-${suffix}` }
    );
    await executeCoinOperation(
      agentActor,
      TEST_META,
      { targetUserId: player.id, amount: 5000, direction: "ALLOCATE", idempotencyKey: `p6-c4-${suffix}` }
    );

    // Create 2 markets: MATCH and SESSION
    const { market: matchMarket } = await createMarketForAdmin(
      adminActor,
      TEST_META,
      { sportOrCategory: "Cricket", eventName: `P6 Match ${suffix}`, marketType: "MATCH" }
    );
    const { market: sessionMarket } = await createMarketForAdmin(
      adminActor,
      TEST_META,
      { sportOrCategory: "Cricket", eventName: `P6 Session ${suffix}`, marketType: "SESSION" }
    );

    // Place 2 Match bets (one will LOSE, one will WIN) + 2 Session bets (one will WIN, one will LOSE)
    const matchLoseRes = await placePlayerBetWithSnapshot(
      playerActor,
      TEST_META,
      {
        marketId: matchMarket.id,
        selection: "TEAM_B",
        side: "BACK",
        oddsOrRun: "2.0000",
        stake: "1000.0000",
        idempotencyKey: `p6-b1-${suffix}`,
      }
    );
    const matchLoseBet = (matchLoseRes as { body: { bet: { id: string } } }).body.bet;

    const matchWinRes = await placePlayerBetWithSnapshot(
      playerActor,
      TEST_META,
      {
        marketId: matchMarket.id,
        selection: "TEAM_A",
        side: "BACK",
        oddsOrRun: "2.0000",
        stake: "500.0000",
        idempotencyKey: `p6-b2-${suffix}`,
      }
    );
    const matchWinBet = (matchWinRes as { body: { bet: { id: string } } }).body.bet;

    const sessionWinRes = await placePlayerBetWithSnapshot(
      playerActor,
      TEST_META,
      {
        marketId: sessionMarket.id,
        selection: "45_YES",
        side: "YES",
        oddsOrRun: "45.0000",
        stake: "400.0000",
        idempotencyKey: `p6-b3-${suffix}`,
      }
    );
    const sessionWinBet = (sessionWinRes as { body: { bet: { id: string } } }).body.bet;

    const sessionLoseRes = await placePlayerBetWithSnapshot(
      playerActor,
      TEST_META,
      {
        marketId: sessionMarket.id,
        selection: "55_NO",
        side: "NO",
        oddsOrRun: "55.0000",
        stake: "600.0000",
        idempotencyKey: `p6-b4-${suffix}`,
      }
    );
    const sessionLoseBet = (sessionLoseRes as { body: { bet: { id: string } } }).body.bet;

    // Mid-bet commission policy change (OPTION A must keep original 3/2/1 & 2/1.5/0.5 on open bets!)
    await updateDirectChildCommissionPolicy(
      saActor,
      agent.id,
      { matchCommPct: "0.5000", sessionCommPct: "0.2500" },
      TEST_META
    );

    // Settle Match Market (TEAM_A wins => matchWinBet WON, matchLoseBet LOST -1000)
    await settleMarketAndPostPl(
      adminActor,
      TEST_META,
      {
        marketId: matchMarket.id,
        settlementKey: `p6-settle-m-${suffix}`,
        declaredResult: "TEAM_A",
        winningSelection: "TEAM_A",
        idempotencyKey: `p6-sm-${suffix}`,
      }
    );

    // Settle Session Market (45_YES wins, 55_NO loses)
    await settleMarketAndPostPl(
      adminActor,
      TEST_META,
      {
        marketId: sessionMarket.id,
        settlementKey: `p6-settle-s-${suffix}`,
        declaredResult: "45_YES",
        winningSelection: "45_YES",
        idempotencyKey: `p6-ss-${suffix}`,
      }
    );

    // Verify Match Commission Settlements
    const commLoseMatch = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: matchLoseBet.id, commissionType: "MATCH" } },
      include: { distributions: true },
    });
    expect(commLoseMatch?.status).toBe("POSTED");
    expect(new Decimal(commLoseMatch!.basisAmount.toString()).toFixed(4)).toBe("1000.0000");
    // 3% of 1000 = 30.0000 (snapshot preserved 3/2/1 despite mid-bet change to 0.5!)
    expect(new Decimal(commLoseMatch!.totalCommission.toString()).toFixed(4)).toBe("30.0000");
    const agentMatchDist = commLoseMatch!.distributions.find((d) => d.beneficiaryUserId === agent.id);
    expect(new Decimal(agentMatchDist!.commissionAmount.toString()).toFixed(4)).toBe("10.0000");

    const commWinMatch = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: matchWinBet.id, commissionType: "MATCH" } },
    });
    expect(commWinMatch?.status).toBe("ZERO_NOOP");
    expect(new Decimal(commWinMatch!.totalCommission.toString()).toFixed(4)).toBe("0.0000");

    // Verify Session Commission Settlements (BOTH Win and Lose generate commission on Stake)
    const commWinSession = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: sessionWinBet.id, commissionType: "SESSION" } },
    });
    expect(commWinSession?.status).toBe("POSTED");
    expect(new Decimal(commWinSession!.basisAmount.toString()).toFixed(4)).toBe("400.0000");
    expect(new Decimal(commWinSession!.totalCommission.toString()).toFixed(4)).toBe("8.0000"); // 2% of 400

    const commLoseSession = await prisma.commissionSettlement.findUnique({
      where: { betId_commissionType: { betId: sessionLoseBet.id, commissionType: "SESSION" } },
    });
    expect(commLoseSession?.status).toBe("POSTED");
    expect(new Decimal(commLoseSession!.basisAmount.toString()).toFixed(4)).toBe("600.0000");
    expect(new Decimal(commLoseSession!.totalCommission.toString()).toFixed(4)).toBe("12.0000"); // 2% of 600

    // Verify Reversal of Match Commission transaction
    expect(commLoseMatch?.financialTransactionId).toBeTruthy();
    await reverseFinancialTransaction(adminActor, TEST_META, {
      transactionId: commLoseMatch!.financialTransactionId!,
      reason: "Phase 6 Commission Reversal Test",
      idempotencyKey: `p6-rev-${suffix}`,
    });

    const reversedComm = await prisma.commissionSettlement.findUnique({
      where: { id: commLoseMatch!.id },
    });
    expect(reversedComm?.status).toBe("REVERSED");

    // Verify Global Financial Reconciliation passes with 0 discrepancies
    const recon = await runReconciliationCheck({ persistRun: true });
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
  }, 60_000);
});
