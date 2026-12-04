import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resetRateLimitForTests } from "@/server/auth/rate-limit";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import {
  auditParentPlAllocations,
  getPlShareOverviewForActor,
  getUserPlShareDetailsForActor,
  updateDirectChildPlShare,
} from "@/server/finance/pl-share.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import { createDirectChildUser, HierarchyForbiddenError, canViewTargetUser } from "@/server/rbac/hierarchy";

const TEST_META: RequestMeta = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-phase43",
  requestId: "req-phase43-int",
};

function actorFromUser(user: {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  status: "ACTIVE" | "SUSPENDED" | "LOCKED" | "BET_LOCKED";
  preferredLocale?: string;
  parentId: string | null;
}): AuthenticatedActor {
  return {
    sessionId: "sess-phase43-int",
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

describe("Phase 4.3 Integration Tests — Non-Destructive SUB_ADMIN Migration, Ownership & Configurable P&L Sharing", () => {
  let dbAvailable = false;

  beforeAll(async () => {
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

  beforeEach(async () => {
    await resetRateLimitForTests();
  });

  it("verifies SUB_ADMIN archival, direct MASTER reparenting to MASTER_ADMIN, Cash/Coin preservation, and PASS reconciliation", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const archives = await prisma.legacySubAdminArchive.findMany();
    expect(archives.length).toBeGreaterThanOrEqual(2);

    const subAArchive = archives.find((a) => a.originalUsername === "subadmin_a");
    expect(subAArchive).toBeDefined();
    expect(subAArchive!.originalRole).toBe("SUB_ADMIN");
    expect(Number(subAArchive!.availableCoinsAtArchive.toString())).toBeGreaterThan(0);
    expect(Number(subAArchive!.cashNetAtArchive.toString())).toBeGreaterThan(0);

    // Legacy user row keeps exact ID & frozen balance while locked/archived
    const subAUser = await prisma.user.findUniqueOrThrow({
      where: { id: subAArchive!.legacyUserId },
      include: { account: true },
    });
    expect(subAUser.isArchived).toBe(true);
    expect(subAUser.status).toBe("LOCKED");
    expect(subAUser.account?.availableCoins.toString()).toBe(subAArchive!.availableCoinsAtArchive.toString());

    // master_a is reparented directly to masteradmin and historical Cash transactions remain intact
    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterA = await prisma.user.findUniqueOrThrow({ where: { username: "master_a" } });
    expect(masterA.parentId).toBe(masterAdmin.id);
    expect(masterA.isArchived).toBe(false);

    const preservedCashCount = await prisma.cashTransaction.count({
      where: { parentUserId: subAUser.id, childUserId: masterA.id },
    });
    expect(preservedCashCount).toBeGreaterThan(0);

    // Full double-entry financial reconciliation stays PASS with 0 discrepancies
    const recon = await runReconciliationCheck({ persistRun: true });
    expect(recon.status).toBe("PASS");
    expect(recon.discrepanciesCount).toBe(0);
    expect(recon.summary.treasuryNetIssued).toBe(recon.summary.totalUserHoldings);
    expect(recon.summary.cashConservationDiff).toBe("0.0000");
  });

  it("enforces configurable P&L sharing policies, hierarchy cap guards, downline reduction blocks, cross-branch isolation & audit trail", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterB = await prisma.user.findUniqueOrThrow({ where: { username: "master_b" } });
    const suffix = Date.now().toString().slice(-6);

    const mst = await createDirectChildUser(
      actorFromUser(masterAdmin),
      { username: `pl_mst_${suffix}`, fullName: "PL Master", password: "StrongPassword123!", role: "MASTER" },
      TEST_META
    );
    const sup = await createDirectChildUser(
      actorFromUser(mst),
      { username: `pl_sup_${suffix}`, fullName: "PL Super", password: "StrongPassword123!", role: "SUPER_AGENT" },
      TEST_META
    );
    const agt = await createDirectChildUser(
      actorFromUser(sup),
      { username: `pl_agt_${suffix}`, fullName: "PL Agent", password: "StrongPassword123!", role: "AGENT" },
      TEST_META
    );
    const cli = await createDirectChildUser(
      actorFromUser(agt),
      { username: `pl_cli_${suffix}`, fullName: "PL Player", password: "StrongPassword123!", role: "PLAYER" },
      TEST_META
    );

    try {
      // Initially 0% configured; Master cannot grant > 0% before receiving grant from Master Admin
      await expect(
        updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "15" }, TEST_META)
      ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED" });

      // Master Admin grants 25.50% (within remaining 30% headroom alongside master_a=70%)
      const grantMst = await updateDirectChildPlShare(
        actorFromUser(masterAdmin),
        mst.id,
        { plSharePct: "25.50", reason: `Initial master policy ${suffix}` },
        TEST_META
      );
      expect(grantMst.previousPlSharePct).toBe("0.00");
      expect(grantMst.plSharePct).toBe("25.50");
      expect(grantMst.policyMetadata.settlementFormulaStatus).toBe("CONFIRMED_DIFFERENTIAL_OPTION_A");

      // mst grants 15% to sup; sup attempts 20% to agt -> blocked; sup grants 10% to agt -> passes
      await updateDirectChildPlShare(
        actorFromUser(mst),
        sup.id,
        { plSharePct: "15", reason: "Super agent policy" },
        TEST_META
      );

      await expect(
        updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "20" }, TEST_META)
      ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED" });

      await updateDirectChildPlShare(
        actorFromUser(sup),
        agt.id,
        { plSharePct: "10", reason: "Agent policy" },
        TEST_META
      );

      // Master Admin cannot reduce mst below sup's active 15%
      await expect(
        updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "10" }, TEST_META)
      ).rejects.toMatchObject({ code: "DOWNLINE_TOTAL_EXCEEDS_NEW_CAP" });

      // Agent cannot grant share to PLAYER
      await expect(
        updateDirectChildPlShare(actorFromUser(agt), cli.id, { plSharePct: "10" }, TEST_META)
      ).rejects.toMatchObject({ code: "PL_CONFIG_FORBIDDEN" });

      // Sibling branch master_b cannot inspect or edit mst / sup
      expect(await canViewTargetUser(actorFromUser(masterB), mst.id)).toBe(false);
      await expect(
        getUserPlShareDetailsForActor(actorFromUser(masterB), mst.id)
      ).rejects.toMatchObject({ code: "BRANCH_FORBIDDEN" });

      // Audit trail captures before/after state + actor + reason + aggregate fields
      const overview = await getPlShareOverviewForActor(actorFromUser(mst));
      expect(overview.actor.effectivePlSharePct).toBe("25.50");
      expect(overview.actor.totalAllocatedToChildrenPct).toBe("15.00");
      expect(overview.actor.remainingAllocationCapacityPct).toBe("10.50");
      expect(overview.children[0].plSharePct).toBe("15.00");
      expect(overview.children[0].totalDownlineAllocatedPct).toBe("10.00");
      expect(overview.recentAuditLogs.length).toBeGreaterThanOrEqual(2);

      // Skip-level check cleanly throws HierarchyForbiddenError
      await expect(
        createDirectChildUser(
          actorFromUser(masterAdmin),
          { username: `bad_skip43_${suffix}`, fullName: "Skip", password: "StrongPassword123!", role: "AGENT" },
          TEST_META
        )
      ).rejects.toThrow(HierarchyForbiddenError);
    } finally {
      // Non-destructively reset synthetic test entitlements bottom-up so masteradmin keeps full headroom
      await updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "0", reason: "Test cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "0", reason: "Test cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "0", reason: "Test cleanup" }, TEST_META).catch(() => {});
    }
  });

  it("enforces exact Phase 4.3.1 Parent-Controlled matrix (70->50->49/40/30/25/50 allowed, 51/70 rejected), unauthorized 403s, version preservation & concurrency", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterA = await prisma.user.findUniqueOrThrow({ where: { username: "master_a" } });
    const superA = await prisma.user.findUniqueOrThrow({ where: { username: "superagent_a" } });
    const agentA = await prisma.user.findUniqueOrThrow({ where: { username: "agent_a" } });
    const masterB = await prisma.user.findUniqueOrThrow({ where: { username: "master_b" } });
    const suffix = `431_${Date.now().toString().slice(-6)}`;

    // Save seeded chain percentages & free headroom cleanly for 70% matrix, then restore in finally
    const getActivePct = async (userId: string) => {
      const e = await prisma.userEntitlement.findFirst({ where: { userId, effectiveTo: null }, select: { plSharePct: true } });
      return e?.plSharePct.toString() ?? "0";
    };
    const [origMasterAPct, origSuperAPct, origAgentAPct] = await Promise.all([
      getActivePct(masterA.id),
      getActivePct(superA.id),
      getActivePct(agentA.id),
    ]);

    const mst = await createDirectChildUser(
      actorFromUser(masterAdmin),
      { username: `p431_mst_${suffix}`, fullName: "P431 Master", password: "StrongPassword123!", role: "MASTER" },
      TEST_META
    );
    const sup = await createDirectChildUser(
      actorFromUser(mst),
      { username: `p431_sup_${suffix}`, fullName: "P431 Super", password: "StrongPassword123!", role: "SUPER_AGENT" },
      TEST_META
    );
    const agt = await createDirectChildUser(
      actorFromUser(sup),
      { username: `p431_agt_${suffix}`, fullName: "P431 Agent", password: "StrongPassword123!", role: "AGENT" },
      TEST_META
    );
    const cli = await createDirectChildUser(
      actorFromUser(agt),
      { username: `p431_cli_${suffix}`, fullName: "P431 Player", password: "StrongPassword123!", role: "PLAYER" },
      TEST_META
    );

    const accSnapshotsBefore = await prisma.account.findMany({
      where: { userId: { in: [masterAdmin.id, mst.id, sup.id, agt.id, cli.id] } },
      select: { userId: true, availableCoins: true, walletBalance: true },
    });

    try {
      await updateDirectChildPlShare(actorFromUser(superA), agentA.id, { plSharePct: "0", reason: "Temp headroom" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(masterA), superA.id, { plSharePct: "0", reason: "Temp headroom" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(masterAdmin), masterA.id, { plSharePct: "0", reason: "Temp headroom" }, TEST_META);

      // 1. MASTER_ADMIN grants MASTER = 70%, MASTER grants SUPER_AGENT = 50%
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "70", reason: "Root grant 70%" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "50", reason: "Master grant 50%" }, TEST_META);

      // 2. Mandatory numerical validation matrix for SUPER_AGENT (has 50%) -> AGENT:
      for (const validPct of ["49", "40", "30", "25", "50"]) {
        const res = await updateDirectChildPlShare(
          actorFromUser(sup),
          agt.id,
          { plSharePct: validPct, reason: `Grant ${validPct}%` },
          TEST_META
        );
        expect(Number(res.plSharePct)).toBe(Number(validPct));
      }

      // 51% & 70% must be rejected with 422 PL_CAP_EXCEEDED without mutating stored 50.0000%
      for (const badPct of ["51", "70"]) {
        await expect(
          updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: badPct }, TEST_META)
        ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED", statusCode: 422 });
      }
      const activeAgtEnt = await prisma.userEntitlement.findFirstOrThrow({
        where: { userId: agt.id, effectiveTo: null },
      });
      expect(activeAgtEnt.plSharePct.toString()).toBe("50");

      // 3. Unauthorized mutations: self, parent, sibling, cross-branch, AGENT->PLAYER, PLAYER->any
      await expect(
        updateDirectChildPlShare(actorFromUser(sup), sup.id, { plSharePct: "75" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "SELF_PL_EDIT_FORBIDDEN" });

      await expect(
        updateDirectChildPlShare(actorFromUser(sup), mst.id, { plSharePct: "20" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "NOT_DIRECT_CHILD" });

      await expect(
        updateDirectChildPlShare(actorFromUser(masterB), mst.id, { plSharePct: "10" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "NOT_DIRECT_CHILD" });

      await expect(
        updateDirectChildPlShare(actorFromUser(masterB), sup.id, { plSharePct: "10" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "NOT_DIRECT_CHILD" });

      await expect(
        updateDirectChildPlShare(actorFromUser(masterAdmin), agt.id, { plSharePct: "20" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "NOT_DIRECT_CHILD" });

      await expect(
        updateDirectChildPlShare(actorFromUser(agt), cli.id, { plSharePct: "10" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "PL_CONFIG_FORBIDDEN" });

      await expect(
        updateDirectChildPlShare(actorFromUser(cli), cli.id, { plSharePct: "10" }, TEST_META)
      ).rejects.toMatchObject({ statusCode: 403, code: "PL_CONFIG_FORBIDDEN" });

      // 4. Downline integrity: MASTER cannot lower sup from 50% to 30% while agt holds 50%; succeeds once agt reduced to 25%
      await expect(
        updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "30" }, TEST_META)
      ).rejects.toMatchObject({ code: "DOWNLINE_TOTAL_EXCEEDS_NEW_CAP", statusCode: 422 });

      await updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "25" }, TEST_META);
      const loweredSup = await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "30" }, TEST_META);
      expect(loweredSup.plSharePct).toBe("30.00");

      // 5. Preserve all historical entitlement versions + full AuditLog metadata
      const agtVersions = await prisma.userEntitlement.findMany({
        where: { userId: agt.id },
        orderBy: { effectiveFrom: "asc" },
      });
      expect(agtVersions.length).toBe(7);
      expect(agtVersions.filter((v) => v.effectiveTo === null)).toHaveLength(1);
      expect(agtVersions.filter((v) => v.effectiveTo !== null)).toHaveLength(6);

      const agtDetails = await getUserPlShareDetailsForActor(actorFromUser(masterAdmin), agt.id);
      expect(agtDetails.auditLogs.length).toBeGreaterThanOrEqual(6);
      expect(agtDetails.auditLogs[0].requestId).toBe(TEST_META.requestId);
      expect(agtDetails.auditLogs[0].ipAddress).toBe(TEST_META.ipAddress);
      expect(agtDetails.auditLogs[0].userAgent).toBe(TEST_META.userAgent);
      expect(agtDetails.auditLogs[0].actorRole).toBe("SUPER_AGENT");

      // 6. Concurrent update serialization test
      await Promise.allSettled([
        updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "26" }, TEST_META),
        updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "29" }, TEST_META),
      ]);
      const [finalSupEnt, finalAgtEnt] = await Promise.all([
        prisma.userEntitlement.findFirstOrThrow({ where: { userId: sup.id, effectiveTo: null } }),
        prisma.userEntitlement.findFirstOrThrow({ where: { userId: agt.id, effectiveTo: null } }),
      ]);
      expect(Number(finalAgtEnt.plSharePct.toString())).toBeLessThanOrEqual(Number(finalSupEnt.plSharePct.toString()));

      // 7. Coin Wallet & Cash balances remain completely unchanged; reconciliation stays PASS
      const accSnapshotsAfter = await prisma.account.findMany({
        where: { userId: { in: [masterAdmin.id, mst.id, sup.id, agt.id, cli.id] } },
        select: { userId: true, availableCoins: true, walletBalance: true },
      });
      expect(
        accSnapshotsAfter.map((a) => ({ ...a, availableCoins: a.availableCoins.toString(), walletBalance: a.walletBalance.toString() }))
      ).toEqual(
        accSnapshotsBefore.map((a) => ({ ...a, availableCoins: a.availableCoins.toString(), walletBalance: a.walletBalance.toString() }))
      );

      const recon = await runReconciliationCheck({ persistRun: true });
      expect(recon.status).toBe("PASS");
      expect(recon.discrepanciesCount).toBe(0);
    } finally {
      await updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterAdmin), masterA.id, { plSharePct: origMasterAPct, reason: "Restore" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterA), superA.id, { plSharePct: origSuperAPct, reason: "Restore" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(superA), agentA.id, { plSharePct: origAgentAPct, reason: "Restore" }, TEST_META).catch(() => {});
    }
  });

  it("Phase 4.3.2: enforces cumulative multi-child pool (Examples A/B/C), capacity release, concurrent multi-child race, audit pool metadata & exception check", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const masterAdmin = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const masterA = await prisma.user.findUniqueOrThrow({ where: { username: "master_a" } });
    const superA = await prisma.user.findUniqueOrThrow({ where: { username: "superagent_a" } });
    const agentA = await prisma.user.findUniqueOrThrow({ where: { username: "agent_a" } });

    const getActivePct = async (userId: string) => {
      const e = await prisma.userEntitlement.findFirst({ where: { userId, effectiveTo: null }, select: { plSharePct: true } });
      return e?.plSharePct.toString() ?? "0";
    };
    const [origMasterAPct, origSuperAPct, origAgentAPct] = await Promise.all([
      getActivePct(masterA.id),
      getActivePct(superA.id),
      getActivePct(agentA.id),
    ]);

    const suffix = `432_${Date.now().toString().slice(-6)}`;
    const mst = await createDirectChildUser(
      actorFromUser(masterAdmin),
      { username: `p432_mst_${suffix}`, fullName: "P432 Master", password: "StrongPassword123!", role: "MASTER" },
      TEST_META
    );
    const supA = await createDirectChildUser(
      actorFromUser(mst),
      { username: `p432_supA_${suffix}`, fullName: "SA A", password: "StrongPassword123!", role: "SUPER_AGENT" },
      TEST_META
    );
    const supB = await createDirectChildUser(
      actorFromUser(mst),
      { username: `p432_supB_${suffix}`, fullName: "SA B", password: "StrongPassword123!", role: "SUPER_AGENT" },
      TEST_META
    );
    const supC = await createDirectChildUser(
      actorFromUser(mst),
      { username: `p432_supC_${suffix}`, fullName: "SA C", password: "StrongPassword123!", role: "SUPER_AGENT" },
      TEST_META
    );
    const agtA = await createDirectChildUser(
      actorFromUser(supA),
      { username: `p432_agtA_${suffix}`, fullName: "Agt A", password: "StrongPassword123!", role: "AGENT" },
      TEST_META
    );
    const agtB = await createDirectChildUser(
      actorFromUser(supA),
      { username: `p432_agtB_${suffix}`, fullName: "Agt B", password: "StrongPassword123!", role: "AGENT" },
      TEST_META
    );
    const agtC = await createDirectChildUser(
      actorFromUser(supA),
      { username: `p432_agtC_${suffix}`, fullName: "Agt C", password: "StrongPassword123!", role: "AGENT" },
      TEST_META
    );

    try {
      await updateDirectChildPlShare(actorFromUser(superA), agentA.id, { plSharePct: "0", reason: "Temp headroom" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(masterA), superA.id, { plSharePct: "0", reason: "Temp headroom" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(masterAdmin), masterA.id, { plSharePct: "0", reason: "Temp headroom" }, TEST_META);

      // Example B: MASTER receives 70% from MASTER_ADMIN; grants SA A=40%, SA B=20% (Total 60%, Rem 10%)
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "70", reason: "Example B master 70%" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(mst), supA.id, { plSharePct: "40", reason: "SA A 40%" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(mst), supB.id, { plSharePct: "20", reason: "SA B 20%" }, TEST_META);

      const mstOverviewMid = await getPlShareOverviewForActor(actorFromUser(mst));
      expect(mstOverviewMid.actor.totalAllocatedToChildrenPct).toBe("60.00");
      expect(mstOverviewMid.actor.remainingAllocationCapacityPct).toBe("10.00");

      // SA C requesting 11% -> rejected 422 PL_CAP_EXCEEDED; SA C requesting 10% -> allowed (70% pool 100% allocated)
      await expect(
        updateDirectChildPlShare(actorFromUser(mst), supC.id, { plSharePct: "11" }, TEST_META)
      ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED", statusCode: 422 });
      const saCMax = await updateDirectChildPlShare(actorFromUser(mst), supC.id, { plSharePct: "10" }, TEST_META);
      expect(saCMax.newAggregateAllocatedPct).toBe("70.00");
      expect(saCMax.remainingCapacityPct).toBe("0.00");

      // Release SA C back to 0%, then raise SA A 40% -> 50% (total = 70% remaining 0%)
      await updateDirectChildPlShare(actorFromUser(mst), supC.id, { plSharePct: "0", reason: "Release SA C" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(mst), supA.id, { plSharePct: "50", reason: "Allocate SA A 50%" }, TEST_META);

      // Example A: supA holds 50%; grants agtA=30%, agtB=15% (45% allocated, 5% free)
      await updateDirectChildPlShare(actorFromUser(supA), agtA.id, { plSharePct: "30" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(supA), agtB.id, { plSharePct: "15" }, TEST_META);

      const supAOverview = await getPlShareOverviewForActor(actorFromUser(supA));
      expect(supAOverview.actor.totalAllocatedToChildrenPct).toBe("45.00");
      expect(supAOverview.actor.remainingAllocationCapacityPct).toBe("5.00");

      await expect(
        updateDirectChildPlShare(actorFromUser(supA), agtC.id, { plSharePct: "6" }, TEST_META)
      ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED", statusCode: 422 });

      const agtCGranted = await updateDirectChildPlShare(
        actorFromUser(supA),
        agtC.id,
        { plSharePct: "5", reason: "Example A exact remaining 5%" },
        TEST_META
      );
      expect(agtCGranted.previousAggregateAllocatedPct).toBe("45.00");
      expect(agtCGranted.newAggregateAllocatedPct).toBe("50.00");
      expect(agtCGranted.remainingCapacityPct).toBe("0.00");

      // Example C: MASTER attempts to reduce supA from 50% to 40% while agents sum to 50% -> rejected DOWNLINE_TOTAL_EXCEEDS_NEW_CAP
      await expect(
        updateDirectChildPlShare(actorFromUser(mst), supA.id, { plSharePct: "40" }, TEST_META)
      ).rejects.toMatchObject({ code: "DOWNLINE_TOTAL_EXCEEDS_NEW_CAP", statusCode: 422 });

      // Release capacity by lowering agtA 30->20 (total becomes 40%); now reducing supA 50->40% succeeds!
      await updateDirectChildPlShare(actorFromUser(supA), agtA.id, { plSharePct: "20", reason: "Release 10% headroom" }, TEST_META);
      const reducedSupA = await updateDirectChildPlShare(actorFromUser(mst), supA.id, { plSharePct: "40" }, TEST_META);
      expect(reducedSupA.plSharePct).toBe("40.00");

      // Concurrent sibling race: agtA currently 20%, agtB 15%, agtC 5% (total=40%, pool=40%, rem=0%).
      // Lower agtB->0 and agtC->0 so remaining=20%, then fire TWO simultaneous 15% increases on agtB and agtC:
      // at most ONE can win (total = 35% <= 40%), the other MUST fail 422 PL_CAP_EXCEEDED!
      await updateDirectChildPlShare(actorFromUser(supA), agtB.id, { plSharePct: "0" }, TEST_META);
      await updateDirectChildPlShare(actorFromUser(supA), agtC.id, { plSharePct: "0" }, TEST_META);

      const raceResults = await Promise.allSettled([
        updateDirectChildPlShare(actorFromUser(supA), agtB.id, { plSharePct: "15", reason: "Race B" }, TEST_META),
        updateDirectChildPlShare(actorFromUser(supA), agtC.id, { plSharePct: "15", reason: "Race C" }, TEST_META),
      ]);
      const fulfilledCount = raceResults.filter((r) => r.status === "fulfilled").length;
      const rejectedCount = raceResults.filter((r) => r.status === "rejected").length;
      expect(fulfilledCount).toBe(1);
      expect(rejectedCount).toBe(1);

      const postRaceOverview = await getPlShareOverviewForActor(actorFromUser(supA));
      expect(Number(postRaceOverview.actor.totalAllocatedToChildrenPct)).toBe(35);
      expect(Number(postRaceOverview.actor.remainingAllocationCapacityPct)).toBe(5);

      // Verify full pool AuditLog metadata & live auditParentPlAllocations === COMPLIANT
      const detailsAgtC = await getUserPlShareDetailsForActor(actorFromUser(masterAdmin), agtC.id);
      const latestAudit = detailsAgtC.auditLogs[0];
      expect(latestAudit.actorRole).toBe("SUPER_AGENT");
      expect(latestAudit.requestId).toBe(TEST_META.requestId);
      expect(latestAudit.ipAddress).toBe(TEST_META.ipAddress);
      expect(latestAudit.userAgent).toBe(TEST_META.userAgent);
      expect((latestAudit.afterState as Record<string, unknown>).newAggregateAllocatedPct).toBeDefined();
      expect((latestAudit.afterState as Record<string, unknown>).remainingCapacityPct).toBeDefined();

      const allocAudit = await auditParentPlAllocations();
      expect(allocAudit.status).toBe("COMPLIANT");
      expect(allocAudit.exceptionCount).toBe(0);
    } finally {
      await updateDirectChildPlShare(actorFromUser(supA), agtA.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(supA), agtB.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(supA), agtC.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(mst), supA.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(mst), supB.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(mst), supC.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "0", reason: "Cleanup" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterAdmin), masterA.id, { plSharePct: origMasterAPct, reason: "Restore" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(masterA), superA.id, { plSharePct: origSuperAPct, reason: "Restore" }, TEST_META).catch(() => {});
      await updateDirectChildPlShare(actorFromUser(superA), agentA.id, { plSharePct: origAgentAPct, reason: "Restore" }, TEST_META).catch(() => {});
    }
  });
});
