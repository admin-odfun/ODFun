import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";
import { prisma } from "@/lib/prisma";
import { resetServerEnvCacheForTests } from "@/lib/env";
import { hashPasswordArgon2id, verifyPasswordArgon2id } from "@/server/auth/password";
import { createPasswordResetRequest, completePasswordReset } from "@/server/auth/password-reset";
import {
  createMfaChallenge,
  disableTotpMfa,
  enableTotpMfa,
  setupTotpMfa,
  verifyMfaChallengeCode,
} from "@/server/auth/mfa";
import { resetRateLimitForTests } from "@/server/auth/rate-limit";
import {
  createAuthSession,
  getAuthenticatedActorFromToken,
  revokeSessionById,
} from "@/server/auth/session";
import {
  canManageTargetUser,
  canViewTargetUser,
  createDirectChildUser,
  HierarchyForbiddenError,
  listAuthorizedDownlineUsers,
  updateDescendantStatus,
} from "@/server/rbac/hierarchy";

const TEST_META = {
  ipAddress: "127.0.0.1",
  userAgent: "Vitest-Integration/1.0",
  requestId: "req-test-001",
};

let dbAvailable = false;

describe("Phase 3 Integration Tests — PostgreSQL Triggers, Auth, MFA, Reset & 6-Role RBAC", () => {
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

  it("verifies PostgreSQL append-only triggers reject UPDATE and DELETE on ledger_entries & audit_logs", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running to validate database migrations and triggers.");
    }

    const master = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    const audit = await prisma.auditLog.create({
      data: {
        actorUserId: master.id,
        actorRole: "MASTER_ADMIN",
        action: "INTEGRATION_TRIGGER_TEST",
        targetType: "USER",
        targetId: master.id,
      },
    });

    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ${audit.id}::uuid`
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${audit.id}::uuid`
    ).rejects.toThrow(/append-only/i);

    const testGroupId = crypto.randomUUID();
    const ledger = await prisma.ledgerEntry.create({
      data: {
        entryGroupId: testGroupId,
        accountScope: "USER",
        accountUserId: master.id,
        direction: "CREDIT",
        bucket: "EXPOSURE",
        category: "ADJUSTMENT",
        amount: "1.0000",
        bucketBalanceAfter: "1.0000",
        referenceType: "TEST",
        referenceId: master.id,
        idempotencyKey: `test-${crypto.randomUUID()}`,
      },
    });

    await prisma.ledgerEntry.create({
      data: {
        entryGroupId: testGroupId,
        accountScope: "USER",
        accountUserId: master.id,
        direction: "DEBIT",
        bucket: "EXPOSURE",
        category: "ADJUSTMENT",
        amount: "1.0000",
        bucketBalanceAfter: "0.0000",
        referenceType: "TEST",
        referenceId: master.id,
        reversesEntryId: ledger.id,
        idempotencyKey: `test-offset-${crypto.randomUUID()}`,
      },
    });

    await expect(
      prisma.$executeRaw`UPDATE ledger_entries SET amount = 999 WHERE id = ${ledger.id}`
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$executeRaw`DELETE FROM ledger_entries WHERE id = ${ledger.id}`
    ).rejects.toThrow(/append-only/i);
  });

  it("verifies CHECK constraint rejects negative account balances", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");
    const master = await prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } });
    await expect(
      prisma.$executeRaw`UPDATE accounts SET available_coins = -5 WHERE user_id = ${master.id}::uuid`
    ).rejects.toThrow();
  });

  it("verifies 6-level hierarchy isolation, direct-child creation, privilege escalation blocks & status revocation", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const [masterAdmin, subA, subB, masterA, superA, agentA, playerA] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { username: "masteradmin" } }),
      prisma.user.findUniqueOrThrow({ where: { username: "subadmin_a" } }),
      prisma.user.findUniqueOrThrow({ where: { username: "subadmin_b" } }),
      prisma.user.findUniqueOrThrow({ where: { username: "master_a" } }),
      prisma.user.findUniqueOrThrow({ where: { username: "superagent_a" } }),
      prisma.user.findUniqueOrThrow({ where: { username: "agent_a" } }),
      prisma.user.findUniqueOrThrow({ where: { username: "player_a" } }),
    ]);

    const toActor = (u: typeof masterAdmin) => ({
      sessionId: "sess-test",
      userId: u.id,
      username: u.username,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      status: u.status,
      preferredLocale: u.preferredLocale,
      parentId: u.parentId,
    });

    // Cross-branch isolation: subadmin_a CANNOT view or manage subadmin_b or master_a? Wait: subadmin_a CAN manage master_a, CANNOT view/manage subadmin_b!
    expect(await canViewTargetUser(toActor(subA), masterA.id)).toBe(true);
    expect(await canViewTargetUser(toActor(subA), playerA.id)).toBe(true);
    expect(await canViewTargetUser(toActor(subA), subB.id)).toBe(false);
    expect(await canManageTargetUser(toActor(subA), subB.id)).toBe(false);
    expect(await canViewTargetUser(toActor(subB), playerA.id)).toBe(false);

    // CLIENT cannot view other users or list downline
    expect(await canViewTargetUser(toActor(playerA), agentA.id)).toBe(false);
    await expect(listAuthorizedDownlineUsers(toActor(playerA), {})).rejects.toThrow(
      HierarchyForbiddenError
    );

    // Privilege escalation / skipped level creation blocked
    await expect(
      createDirectChildUser(
        toActor(subA),
        {
          username: `bad_${Date.now()}`,
          fullName: "Bad Role",
          password: "StrongPass123!",
          role: "SUB_ADMIN",
        },
        TEST_META
      )
    ).rejects.toThrow(HierarchyForbiddenError);

    await expect(
      createDirectChildUser(
        toActor(masterA),
        {
          username: `skip_${Date.now()}`,
          fullName: "Skipped Role",
          password: "StrongPass123!",
          role: "CLIENT",
        },
        TEST_META
      )
    ).rejects.toThrow(HierarchyForbiddenError);

    // Valid direct child creation by AGENT -> CLIENT
    const createdClient = await createDirectChildUser(
      toActor(agentA),
      {
        username: `test_client_${Date.now()}`,
        fullName: "Integration Client",
        password: "StrongPass123!",
        role: "CLIENT",
      },
      TEST_META
    );
    expect(createdClient.role).toBe("CLIENT");
    expect(createdClient.parentId).toBe(agentA.id);

    // Downline visibility up the chain
    expect(await canViewTargetUser(toActor(superA), createdClient.id)).toBe(true);
    expect(await canViewTargetUser(toActor(subB), createdClient.id)).toBe(false);

    // Suspending created client revokes active sessions
    const sess = await createAuthSession({ id: createdClient.id }, TEST_META);
    expect(await getAuthenticatedActorFromToken(sess.rawToken)).not.toBeNull();
    await updateDescendantStatus(toActor(agentA), createdClient.id, "SUSPENDED", TEST_META);
    expect(await getAuthenticatedActorFromToken(sess.rawToken)).toBeNull();

    // Cleanup test user
    await prisma.user.delete({ where: { id: createdClient.id } });
  });

  it("verifies full TOTP MFA setup/challenge/backup-code & password-reset session revocation lifecycle", async () => {
    if (!dbAvailable) throw new Error("PostgreSQL must be running.");

    const agent = await prisma.user.findUniqueOrThrow({ where: { username: "agent_a" } });
    const setup = await setupTotpMfa(agent.id, agent.username);
    const totp = new OTPAuth.TOTP({
      issuer: "OD Fun",
      label: agent.username,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(setup.manualSecret),
    });

    const enabled = await enableTotpMfa(agent.id, agent.username, totp.generate());
    expect(enabled.enabled).toBe(true);
    expect(enabled.backupCodes).toHaveLength(8);

    // Challenge -> wrong code increments attempts -> backup code succeeds once -> replay fails
    const ch1 = await createMfaChallenge(agent.id);
    const bad = await verifyMfaChallengeCode(ch1.rawChallengeToken, "000000");
    expect(bad.valid).toBe(false);

    const backupCode = enabled.backupCodes![0];
    const okBackup = await verifyMfaChallengeCode(ch1.rawChallengeToken, backupCode);
    expect(okBackup.valid).toBe(true);
    expect(okBackup.usedBackupCode).toBe(true);

    // Replay same challenge fails
    const replay = await verifyMfaChallengeCode(ch1.rawChallengeToken, totp.generate());
    expect(replay.valid).toBe(false);

    // Disable MFA cleanly
    await disableTotpMfa(agent.id);

    // Password reset lifecycle revokes existing sessions
    const sess = await createAuthSession({ id: agent.id }, TEST_META);
    expect(await getAuthenticatedActorFromToken(sess.rawToken)).not.toBeNull();

    const resetReq = await createPasswordResetRequest(agent.username, TEST_META);
    expect(resetReq.tokenCreated).toBe(true);
    const newPwd = "NewStrongPass#2026";
    const resetDone = await completePasswordReset(resetReq.rawToken!, newPwd, TEST_META);
    expect(resetDone.success).toBe(true);

    // Old session revoked immediately
    expect(await getAuthenticatedActorFromToken(sess.rawToken)).toBeNull();

    // Restore original dev password hash so seed stays consistent
    const devPwd = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";
    const cred = await prisma.userCredential.findUniqueOrThrow({ where: { userId: agent.id } });
    expect(verifyPasswordArgon2id(newPwd, cred.passwordHash)).toBe(true);
    await prisma.userCredential.update({
      where: { userId: agent.id },
      data: { passwordHash: hashPasswordArgon2id(devPwd) },
    });

    // Test individual session revocation
    const s2 = await createAuthSession({ id: agent.id }, TEST_META);
    expect(await revokeSessionById(s2.sessionId, agent.id)).toBe(true);
    expect(await getAuthenticatedActorFromToken(s2.rawToken)).toBeNull();
  });
});
