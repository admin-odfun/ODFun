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
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";
import { updateDirectChildPlShare } from "@/server/finance/pl-share.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import { createDirectChildUser } from "@/server/rbac/hierarchy";

const TEST_META = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-phase44-integration",
  requestId: "req-phase44-int",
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
    preferredLocale: user.preferredLocale ?? "en",
    parentId: user.parentId,
  };
}

describe("Phase 4.4 Integration Tests — OPTION A Bet Snapshots, Differential P&L Settlement, Tamper Protection & Reconciliation", () => {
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

  it("executes full OPTION A snapshot capture, mid-flight P&L policy change isolation, differential settlement, zero-P&L VOID, duplicate block, SQL tamper protection, reversal & PASS reconciliation", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running for Phase 4.4 integration tests.");

    const suffix = Date.now().toString().slice(-6);
    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterA = await prisma.user.findUniqueOrThrow({ where: { username: "master_a" } });
    const superA = await prisma.user.findUniqueOrThrow({ where: { username: "superagent_a" } });
    const agentA = await prisma.user.findUniqueOrThrow({ where: { username: "agent_a" } });
    const masterB = await prisma.user.findUniqueOrThrow({ where: { username: "master_b" } });

    const getActivePct = async (userId: string) => {
      const e = await prisma.userEntitlement.findFirst({
        where: { userId, effectiveTo: null },
        select: { plSharePct: true },
      });
      return e?.plSharePct.toString() ?? "0";
    };

    const [origMasterAPct, origSuperAPct, origAgentAPct] = await Promise.all([
      getActivePct(masterA.id),
      getActivePct(superA.id),
      getActivePct(agentA.id),
    ]);

    // Build an isolated test branch under MASTER_ADMIN using spare 30% pool (or borrow headroom cleanly)
    const mst = await createDirectChildUser(
      actorFromUser(masterAdmin),
      { username: `p44_mst_${suffix}`, fullName: "P44 Master", password: "StrongPassword123!", role: "MASTER" },
      TEST_META
    );
    const sup = await createDirectChildUser(
      actorFromUser(mst),
      { username: `p44_sup_${suffix}`, fullName: "P44 Super", password: "StrongPassword123!", role: "SUPER_AGENT" },
      TEST_META
    );
    const agt = await createDirectChildUser(
      actorFromUser(sup),
      { username: `p44_agt_${suffix}`, fullName: "P44 Agent", password: "StrongPassword123!", role: "AGENT" },
      TEST_META
    );
    const ply = await createDirectChildUser(
      actorFromUser(agt),
      { username: `p44_ply_${suffix}`, fullName: "P44 Player", password: "StrongPassword123!", role: "PLAYER" },
      TEST_META
    );

    try {
      // Temporarily free headroom on master_a so mst can receive 70%
      await updateDirectChildPlShare(actorFromUser(superA), agentA.id, { plSharePct: "0", reason: "P44 temp" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(masterA), superA.id, { plSharePct: "0", reason: "P44 temp" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(masterAdmin), masterA.id, { plSharePct: "0", reason: "P44 temp" }, TEST_META);

      // 1. Fund ply wallet with 5000 Coins down the chain
      await executeCoinOperation(actorFromUser(masterAdmin), TEST_META, {
        targetUserId: mst.id,
        amount: "5000",
        direction: "ALLOCATE",
        idempotencyKey: `p44-a1-${suffix}`,
      });
      await executeCoinOperation(actorFromUser(mst), TEST_META, {
        targetUserId: sup.id,
        amount: "5000",
        direction: "ALLOCATE",
        idempotencyKey: `p44-a2-${suffix}`,
      });
      await executeCoinOperation(actorFromUser(sup), TEST_META, {
        targetUserId: agt.id,
        amount: "5000",
        direction: "ALLOCATE",
        idempotencyKey: `p44-a3-${suffix}`,
      });
      await executeCoinOperation(actorFromUser(agt), TEST_META, {
        targetUserId: ply.id,
        amount: "5000",
        direction: "ALLOCATE",
        idempotencyKey: `p44-a4-${suffix}`,
      });

      // 2. Configure 70 -> 50 -> 30 P&L chain
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "70", reason: "P44 70%" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "50", reason: "P44 50%" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "30", reason: "P44 30%" }, TEST_META);

      // 3. Create Market 1 and place Bet 1 (1000 Coins) -> captures OPTION A snapshot (70/50/30 -> 30/20/20/30)
      const mkt1Res = await createMarketForAdmin(actorFromUser(masterAdmin), TEST_META, {
        sportOrCategory: "Cricket",
        eventName: `IND vs AUS P44 ${suffix}`,
        marketType: "MATCH",
      });
      const mkt1Id = mkt1Res.market.id;

      const bet1Res = await placePlayerBetWithSnapshot(actorFromUser(ply), TEST_META, {
        marketId: mkt1Id,
        selection: "Australia",
        side: "BACK",
        oddsOrRun: "2.00",
        stake: "1000",
        idempotencyKey: `p44-bet1-${suffix}`,
      });
      expect(bet1Res.statusCode).toBe(201);
      const bet1Id = (bet1Res.body.bet as { id: string }).id;

      // 4. Modify P&L shares BEFORE settlement (70 -> 40 -> 10) -> then place Bet 2 (500 Coins)
      await updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "10", reason: "Mid-flight change" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "40", reason: "Mid-flight change" }, TEST_META);

      const bet2Res = await placePlayerBetWithSnapshot(actorFromUser(ply), TEST_META, {
        marketId: mkt1Id,
        selection: "India",
        side: "BACK",
        oddsOrRun: "2.00",
        stake: "500",
        idempotencyKey: `p44-bet2-${suffix}`,
      });
      expect(bet2Res.statusCode).toBe(201);
      const bet2Id = (bet2Res.body.bet as { id: string }).id;

      // Verify Bet 1 kept original 70/50/30 snapshot while Bet 2 captured 70/40/10
      const snap1 = await prisma.betPlSnapshot.findUniqueOrThrow({ where: { betId: bet1Id } });
      const snap2 = await prisma.betPlSnapshot.findUniqueOrThrow({ where: { betId: bet2Id } });
      expect((snap1.chain as Array<{ retainedDifferentialPct: string }>).map((c) => c.retainedDifferentialPct)).toEqual([
        "30.0000",
        "20.0000",
        "20.0000",
        "30.0000",
      ]);
      expect((snap2.chain as Array<{ retainedDifferentialPct: string }>).map((c) => c.retainedDifferentialPct)).toEqual([
        "30.0000",
        "30.0000",
        "30.0000",
        "10.0000",
      ]);

      // 5. Verify SQL immutability triggers block tampering with bet_pl_snapshots & bets.entitlement_snapshot
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE bet_pl_snapshots SET snapshot_hash = 'tampered' WHERE bet_id = '${bet1Id}'::uuid`
        )
      ).rejects.toThrow();
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE bets SET entitlement_snapshot = '{}'::jsonb WHERE id = '${bet1Id}'::uuid`
        )
      ).rejects.toThrow();

      // 6. Settle Market 1 with winningSelection="India" -> Bet 1 LOST (-1000), Bet 2 WON (+500)
      const mstCoinsBefore = (await prisma.account.findUniqueOrThrow({ where: { userId: mst.id } })).availableCoins;
      const settle1Res = await settleMarketAndPostPl(actorFromUser(masterAdmin), TEST_META, {
        marketId: mkt1Id,
        settlementKey: `p44-settle1-${suffix}`,
        declaredResult: "India Won",
        winningSelection: "India",
        idempotencyKey: `p44-settle1-idem-${suffix}`,
      });
      expect(settle1Res.statusCode).toBe(200);

      // Upline availableCoins untouched!
      const mstCoinsAfter = (await prisma.account.findUniqueOrThrow({ where: { userId: mst.id } })).availableCoins;
      expect(mstCoinsAfter.toString()).toBe(mstCoinsBefore.toString());

      // Check Bet 1 PLShareDistribution strictly used 70/50/30 (+300 / +200 / +200 / +300)
      const dist1 = await prisma.pLShareDistribution.findMany({
        where: { betId: bet1Id },
        orderBy: { role: "asc" },
      });
      expect(dist1.map((d) => d.amount.toFixed(4))).toEqual([
        "300.0000",
        "200.0000",
        "200.0000",
        "300.0000",
      ]);

      // Check Bet 2 PLShareDistribution strictly used 70/40/10 (-150 / -150 / -150 / -50)
      const dist2 = await prisma.pLShareDistribution.findMany({
        where: { betId: bet2Id },
        orderBy: { role: "asc" },
      });
      expect(dist2.map((d) => d.amount.toFixed(4))).toEqual([
        "-150.0000",
        "-150.0000",
        "-150.0000",
        "-50.0000",
      ]);

      // Zero commissions touched
      const commCount = await prisma.commissionDistribution.count({
        where: { betId: { in: [bet1Id, bet2Id] } },
      });
      expect(commCount).toBe(0);

      // Duplicate settlement blocked with 409
      await expect(
        settleMarketAndPostPl(actorFromUser(masterAdmin), TEST_META, {
          marketId: mkt1Id,
          settlementKey: `p44-settle1-${suffix}`,
          declaredResult: "India Won",
          winningSelection: "India",
          idempotencyKey: `p44-settle1-dup-${suffix}`,
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      // 7. VOID market -> Zero Net P&L -> ZERO_NOOP, zero ledger PL_SHARE entries
      const mktVoidRes = await createMarketForAdmin(actorFromUser(masterAdmin), TEST_META, {
        sportOrCategory: "Cricket",
        eventName: `Rain Void ${suffix}`,
        marketType: "SESSION",
      });
      const betVoidRes = await placePlayerBetWithSnapshot(actorFromUser(ply), TEST_META, {
        marketId: mktVoidRes.market.id,
        selection: "10 Over Runs",
        side: "YES",
        oddsOrRun: "85",
        stake: "400",
        idempotencyKey: `p44-betvoid-${suffix}`,
      });
      const betVoidId = (betVoidRes.body.bet as { id: string }).id;
      await settleMarketAndPostPl(actorFromUser(masterAdmin), TEST_META, {
        marketId: mktVoidRes.market.id,
        settlementKey: `p44-settlevoid-${suffix}`,
        declaredResult: "Match Abandoned",
        isVoidMarket: true,
        idempotencyKey: `p44-settlevoid-idem-${suffix}`,
      });
      const voidPlSettlement = await prisma.pLSettlement.findUniqueOrThrow({ where: { betId: betVoidId } });
      expect(voidPlSettlement.status).toBe("ZERO_NOOP");
      expect(voidPlSettlement.financialTransactionId).toBeNull();

      // 8. Report branch scoping: agt only sees AGENT rows; master_b forbidden from ply
      const agtReport = await queryPlSettlementReportForActor(actorFromUser(agt), { playerId: ply.id });
      for (const st of agtReport.settlements) {
        expect(st.distributions.every((d) => d.role === "AGENT")).toBe(true);
      }
      await expect(
        queryPlSettlementReportForActor(actorFromUser(masterB), { playerId: ply.id })
      ).rejects.toMatchObject({ statusCode: 403 });

      // 9. Reversal of Bet 1 PL_SHARE transaction by MASTER_ADMIN transitions status -> REVERSED & keeps reconciliation PASS
      const plSet1 = await prisma.pLSettlement.findUniqueOrThrow({ where: { betId: bet1Id } });
      expect(plSet1.financialTransactionId).toBeTruthy();
      await reverseFinancialTransaction(actorFromUser(masterAdmin), TEST_META, {
        transactionId: plSet1.financialTransactionId!,
        reason: "Phase 4.4 P&L reversal verification",
        idempotencyKey: `p44-rev-${suffix}`,
      });
      const plSet1After = await prisma.pLSettlement.findUniqueOrThrow({ where: { betId: bet1Id } });
      expect(plSet1After.status).toBe("REVERSED");

      // 10. Full system reconciliation must PASS cleanly
      const recon = await runReconciliationCheck({ persistRun: true });
      expect(recon.status).toBe("PASS");
      expect(recon.discrepanciesCount).toBe(0);
    } finally {
      // Restore seeded master_a -> superagent_a -> agent_a percentages cleanly
      await updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});

      await updateDirectChildPlShare(actorFromUser(masterAdmin), masterA.id, { plSharePct: origMasterAPct, reason: "Restore" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterA), superA.id, { plSharePct: origSuperAPct, reason: "Restore" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(superA), agentA.id, { plSharePct: origAgentAPct, reason: "Restore" }, TEST_META).catch(() => {});
    }
  });
});
