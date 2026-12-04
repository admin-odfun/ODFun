import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import type { UserRole } from "@prisma/client";
import type { AuthenticatedActor } from "@/server/auth/session";
import { validateBalancedPostingLines } from "@/server/finance/ledger.service";
import { DIRECT_CHILD_ROLE } from "@/server/rbac/hierarchy";

const mockActorRef: { current: AuthenticatedActor | null } = { current: null };
const mockRateLimitAllowed = { current: true };
const mockTransactionFn = vi.fn();
const mockIdempotencyFindUnique = vi.fn();
const mockHierarchyPathFindUnique = vi.fn();
const mockUserFindUnique = vi.fn();
const mockCredentialFindUnique = vi.fn();
const mockFinancialTransactionFindMany = vi.fn();
const mockFinancialTransactionCount = vi.fn();
const mockFinancialTransactionAggregate = vi.fn();

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...actual,
    getAuthenticatedActor: vi.fn(async () => mockActorRef.current),
  };
});

vi.mock("@/server/auth/rate-limit", () => ({
  consumeRateLimit: vi.fn(async () => ({
    allowed: mockRateLimitAllowed.current,
    remaining: mockRateLimitAllowed.current ? 10 : 0,
    retryAfterSeconds: mockRateLimitAllowed.current ? 0 : 30,
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: (...args: unknown[]) => mockTransactionFn(...args),
    idempotencyRecord: {
      findUnique: (...args: unknown[]) => mockIdempotencyFindUnique(...args),
    },
    userHierarchyPath: {
      findUnique: (...args: unknown[]) => mockHierarchyPathFindUnique(...args),
      findMany: vi.fn(async () => []),
    },
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
    },
    userCredential: {
      findUnique: (...args: unknown[]) => mockCredentialFindUnique(...args),
    },
    financialTransaction: {
      findMany: (...args: unknown[]) => mockFinancialTransactionFindMany(...args),
      count: (...args: unknown[]) => mockFinancialTransactionCount(...args),
      aggregate: (...args: unknown[]) => mockFinancialTransactionAggregate(...args),
    },
  },
}));

import { GET as supplyGet, POST as supplyPost } from "@/app/api/v1/coins/supply/route";
import { GET as supplyDetailGet } from "@/app/api/v1/coins/supply/[transactionId]/route";
import { POST as usersPost } from "@/app/api/v1/users/route";
import { POST as adminResetPost } from "@/app/api/v1/users/[userId]/password-reset/route";
import { POST as changePasswordPost } from "@/app/api/v1/auth/password/change/route";
import { GET as googleAuthGet } from "@/app/api/v1/auth/google/route";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

function makeActor(role: UserRole, userId = UUID_1): AuthenticatedActor {
  return {
    sessionId: "sess-p41",
    userId,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@odfun.local`,
    fullName: role,
    role,
    status: "ACTIVE",
    preferredLocale: "hi-en",
    parentId: role === "MASTER_ADMIN" ? null : UUID_2,
    mustChangePassword: false,
  };
}

describe("Phase 4.1 Unit Tests — Master Admin Coin Supply, Google Hold & Hierarchical Provisioning", () => {
  beforeEach(() => {
    mockActorRef.current = null;
    mockRateLimitAllowed.current = true;
    mockTransactionFn.mockReset();
    mockIdempotencyFindUnique.mockReset();
    mockHierarchyPathFindUnique.mockReset();
    mockUserFindUnique.mockReset();
    mockCredentialFindUnique.mockReset();
    mockFinancialTransactionFindMany.mockReset();
    mockFinancialTransactionCount.mockReset();
    mockFinancialTransactionAggregate.mockReset();
  });

  it("enforces strict MASTER_ADMIN authorization on all Coin Supply endpoints", async () => {
    const req = new Request("http://localhost/api/v1/coins/supply");
    expect((await supplyGet(req)).status).toBe(401);
    expect((await supplyPost(req)).status).toBe(401);
    expect(
      (await supplyDetailGet(req, { params: Promise.resolve({ transactionId: UUID_2 }) })).status
    ).toBe(401);

    for (const nonMasterRole of ["SUB_ADMIN", "MASTER", "SUPER_AGENT", "AGENT", "CLIENT"] as UserRole[]) {
      mockActorRef.current = makeActor(nonMasterRole);
      expect((await supplyGet(req)).status).toBe(403);
      expect(
        (
          await supplyPost(
            new Request("http://localhost/api/v1/coins/supply", {
              method: "POST",
              headers: { "Content-Type": "application/json", "Idempotency-Key": "k-1" },
              body: JSON.stringify({ amount: "1000" }),
            })
          )
        ).status
      ).toBe(403);
      expect(
        (await supplyDetailGet(req, { params: Promise.resolve({ transactionId: UUID_2 }) })).status
      ).toBe(403);
    }
  });

  it("validates Coin Supply amounts, Idempotency-Key replay & conflicts, and double-entry ledger balance", async () => {
    mockActorRef.current = makeActor("MASTER_ADMIN", UUID_1);

    // Missing Idempotency-Key
    const missingKeyRes = await supplyPost(
      new Request("http://localhost/api/v1/coins/supply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: "5000" }),
      })
    );
    expect(missingKeyRes.status).toBe(400);

    // Zero, negative, or invalid precision amounts
    for (const bad of ["0", "-500", -10, "10.12345"]) {
      const badRes = await supplyPost(
        new Request("http://localhost/api/v1/coins/supply", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": `bad-${bad}` },
          body: JSON.stringify({ amount: bad }),
        })
      );
      expect(badRes.status).toBe(400);
    }

    // Idempotency replay returns cached 201 & does not invoke $transaction
    const { hashRequestPayload } = await import("@/server/finance/money");
    const hash = hashRequestPayload({
      actorUserId: UUID_1,
      amount: "25000.0000",
      reason: "Initial reserve",
    });

    mockIdempotencyFindUnique.mockResolvedValueOnce({
      requestHash: hash,
      responseStatus: 201,
      responseBody: { supply: { transactionRef: "TXN-SUP-CACHED", amount: "25000.0000" } },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const replayRes = await supplyPost(
      new Request("http://localhost/api/v1/coins/supply", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "sup-replay-1" },
        body: JSON.stringify({ amount: "25000", reason: "Initial reserve" }),
      })
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("X-Idempotency-Replayed")).toBe("true");
    expect(mockTransactionFn).not.toHaveBeenCalled();

    // Conflicting payload with same key returns 409 IDEMPOTENCY_CONFLICT
    mockIdempotencyFindUnique.mockResolvedValueOnce({
      requestHash: hash,
      responseStatus: 201,
      responseBody: { supply: { transactionRef: "TXN-SUP-CACHED" } },
      expiresAt: new Date(Date.now() + 60_000),
    });
    const conflictRes = await supplyPost(
      new Request("http://localhost/api/v1/coins/supply", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "sup-replay-1" },
        body: JSON.stringify({ amount: "99999", reason: "Initial reserve" }),
      })
    );
    expect(conflictRes.status).toBe(409);

    // Double-entry system treasury -> Master Admin lines balance
    const balanced = validateBalancedPostingLines([
      {
        accountScope: "SYSTEM_TREASURY",
        accountUserId: null,
        counterpartyUserId: UUID_1,
        direction: "DEBIT",
        bucket: "COINS",
        amount: new Decimal("25000.0000"),
        bucketBalanceAfter: new Decimal("0.0000"),
      },
      {
        accountScope: "USER",
        accountUserId: UUID_1,
        counterpartyUserId: null,
        direction: "CREDIT",
        bucket: "COINS",
        amount: new Decimal("25000.0000"),
        bucketBalanceAfter: new Decimal("25000.0000"),
      },
    ]);
    expect(balanced.totalDebit.eq(balanced.totalCredit)).toBe(true);
  });

  it("enforces direct-child user creation matrix, confirmPassword validation, duplicate 409 & password reset RBAC", async () => {
    // Mismatched confirmPassword rejected at API Zod layer
    mockActorRef.current = makeActor("SUB_ADMIN", UUID_1);
    const mismatchRes = await usersPost(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "new_master_1",
          fullName: "Master One",
          password: "StrongPassword123!",
          confirmPassword: "DifferentPassword123!",
          role: "MASTER",
        }),
      })
    );
    expect(mismatchRes.status).toBe(400);

    // Skip-level role rejected (403 ROLE_ESCALATION_FORBIDDEN) across every parent tier
    for (const parentRole of ["MASTER_ADMIN", "SUB_ADMIN", "MASTER", "SUPER_AGENT", "AGENT"] as UserRole[]) {
      mockActorRef.current = makeActor(parentRole, UUID_1);
      const allowedChild = DIRECT_CHILD_ROLE[parentRole];
      const forbiddenRole: UserRole = allowedChild === "CLIENT" ? "MASTER_ADMIN" : "CLIENT";

      const escRes = await usersPost(
        new Request("http://localhost/api/v1/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: `esc_${parentRole.toLowerCase()}`,
            fullName: "Escalated User",
            password: "StrongPassword123!",
            confirmPassword: "StrongPassword123!",
            role: forbiddenRole,
          }),
        })
      );
      expect(escRes.status).toBe(403);
    }

    // Duplicate username returns 409
    mockActorRef.current = makeActor("SUB_ADMIN", UUID_1);
    mockTransactionFn.mockRejectedValueOnce({ code: "P2002" });
    const dupRes = await usersPost(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "existing_master",
          fullName: "Duplicate",
          password: "StrongPassword123!",
          confirmPassword: "StrongPassword123!",
          role: "MASTER",
        }),
      })
    );
    expect(dupRes.status).toBe(409);

    // Cross-branch & CLIENT password-reset initiation blocked with 403
    mockActorRef.current = makeActor("CLIENT", UUID_1);
    expect(
      (
        await adminResetPost(
          new Request(`http://localhost/api/v1/users/${UUID_2}/password-reset`, {
            method: "POST",
          }),
          { params: Promise.resolve({ userId: UUID_2 }) }
        )
      ).status
    ).toBe(403);

    mockActorRef.current = makeActor("SUB_ADMIN", UUID_1);
    mockHierarchyPathFindUnique.mockResolvedValueOnce(null);
    expect(
      (
        await adminResetPost(
          new Request(`http://localhost/api/v1/users/${UUID_2}/password-reset`, {
            method: "POST",
          }),
          { params: Promise.resolve({ userId: UUID_2 }) }
        )
      ).status
    ).toBe(403);
  });

  it("keeps Google OAuth returning 503 when unconfigured (on hold) and validates authenticated password change input", async () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSec = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = "";
    process.env.GOOGLE_CLIENT_SECRET = "";
    const { resetServerEnvCacheForTests } = await import("@/lib/env");
    resetServerEnvCacheForTests();

    const googleRes = await googleAuthGet(
      new Request("http://localhost/api/v1/auth/google")
    );
    expect(googleRes.status).toBe(503);
    const googleJson = await googleRes.json();
    expect(googleJson.error.code).toBe("GOOGLE_OAUTH_NOT_CONFIGURED");

    process.env.GOOGLE_CLIENT_ID = prevId;
    process.env.GOOGLE_CLIENT_SECRET = prevSec;
    resetServerEnvCacheForTests();

    mockActorRef.current = makeActor("AGENT", UUID_1);
    const mismatchChange = await changePasswordPost(
      new Request("http://localhost/api/v1/auth/password/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: "OldPassword123!",
          newPassword: "NewStrongPassword123!",
          confirmNewPassword: "WrongConfirm123!",
        }),
      })
    );
    expect(mismatchChange.status).toBe(400);
  });
});
