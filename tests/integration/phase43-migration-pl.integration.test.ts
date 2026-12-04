import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resetRateLimitForTests } from "@/server/auth/rate-limit";
import type { AuthenticatedActor, RequestMeta } from "@/server/auth/session";
import {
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
      { username: `pl_cli_${suffix}`, fullName: "PL Client", password: "StrongPassword123!", role: "CLIENT" },
      TEST_META
    );

    // Initially 0% configured; Master cannot grant > 0% before receiving grant from Master Admin
    await expect(
      updateDirectChildPlShare(actorFromUser(mst), sup.id, { plSharePct: "25" }, TEST_META)
    ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED" });

    // Master Admin grants 75.50% to mst
    const grantMst = await updateDirectChildPlShare(
      actorFromUser(masterAdmin),
      mst.id,
      { plSharePct: "75.50", reason: `Initial master policy ${suffix}` },
      TEST_META
    );
    expect(grantMst.previousPlSharePct).toBe("0.00");
    expect(grantMst.plSharePct).toBe("75.50");
    expect(grantMst.policyMetadata.settlementFormulaStatus).toBe("PENDING_RULE_CONFIRMATION");

    // mst grants 50% to sup; sup attempts 60% to agt -> blocked; sup grants 30% to agt -> passes
    await updateDirectChildPlShare(
      actorFromUser(mst),
      sup.id,
      { plSharePct: "50", reason: "Super agent policy" },
      TEST_META
    );

    await expect(
      updateDirectChildPlShare(actorFromUser(sup), agt.id, { plSharePct: "60" }, TEST_META)
    ).rejects.toMatchObject({ code: "PL_CAP_EXCEEDED" });

    await updateDirectChildPlShare(
      actorFromUser(sup),
      agt.id,
      { plSharePct: "30", reason: "Agent policy" },
      TEST_META
    );

    // Master Admin cannot reduce mst below sup's active 50%
    await expect(
      updateDirectChildPlShare(actorFromUser(masterAdmin), mst.id, { plSharePct: "40" }, TEST_META)
    ).rejects.toMatchObject({ code: "DOWNLINE_SHARE_EXCEEDS_NEW_PCT" });

    // Agent cannot grant share to CLIENT
    await expect(
      updateDirectChildPlShare(actorFromUser(agt), cli.id, { plSharePct: "10" }, TEST_META)
    ).rejects.toMatchObject({ code: "PL_CONFIG_FORBIDDEN" });

    // Sibling branch master_b cannot inspect or edit mst / sup
    expect(await canViewTargetUser(actorFromUser(masterB), mst.id)).toBe(false);
    await expect(
      getUserPlShareDetailsForActor(actorFromUser(masterB), mst.id)
    ).rejects.toMatchObject({ code: "BRANCH_FORBIDDEN" });

    // Audit trail captures before/after state + actor + reason
    const overview = await getPlShareOverviewForActor(actorFromUser(mst));
    expect(overview.actor.effectivePlSharePct).toBe("75.50");
    expect(overview.children[0].plSharePct).toBe("50.00");
    expect(overview.children[0].maxDownlineGrantedPct).toBe("30.00");
    expect(overview.recentAuditLogs.length).toBeGreaterThanOrEqual(2);

    // Skip-level check cleanly throws HierarchyForbiddenError
    await expect(
      createDirectChildUser(
        actorFromUser(masterAdmin),
        { username: `bad_skip43_${suffix}`, fullName: "Skip", password: "StrongPassword123!", role: "AGENT" },
        TEST_META
      )
    ).rejects.toThrow(HierarchyForbiddenError);
  });
});
