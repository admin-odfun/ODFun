import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { calculateDifferentialPlDistribution } from "@/server/finance/bet-pl-settlement.service";
import type { AuthenticatedActor } from "@/server/auth/session";

const mockActorRef: { current: AuthenticatedActor | null } = { current: null };
const mockRateLimitAllowed = { current: true };

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...actual,
    getAuthenticatedActor: vi.fn(async () => mockActorRef.current),
    getSessionActorFromRequest: vi.fn(async () => mockActorRef.current),
  };
});

vi.mock("@/server/auth/rate-limit", () => ({
  consumeRateLimit: vi.fn(async () => ({
    allowed: mockRateLimitAllowed.current,
    retryAfterSeconds: 60,
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    userHierarchyPath: { findUnique: vi.fn(), findMany: vi.fn() },
    market: { findMany: vi.fn(), create: vi.fn() },
    bet: { findMany: vi.fn() },
    pLSettlement: { findMany: vi.fn() },
    parentChildBalance: { findMany: vi.fn() },
    reconciliationRun: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}));

import { POST as usersPost } from "@/app/api/v1/users/route";
import { GET as marketsGet, POST as marketsPost } from "@/app/api/v1/markets/route";
import { POST as marketSettlePost } from "@/app/api/v1/markets/[marketId]/settle/route";
import { GET as betsGet, POST as betsPost } from "@/app/api/v1/bets/route";
import { GET as plReportGet } from "@/app/api/v1/reports/pl/route";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";
const UUID_4 = "44444444-4444-4444-8444-444444444444";
const UUID_PLAYER = "55555555-5555-4555-8555-555555555555";
const UUID_MARKET = "66666666-6666-4666-8666-666666666666";

function makeActor(role: UserRole, userId = UUID_1): AuthenticatedActor {
  return {
    sessionId: "sess-44",
    userId,
    username: `user_${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@odfun.local`,
    fullName: `Test ${role}`,
    role,
    status: "ACTIVE",
    preferredLocale: "en",
    parentId: null,
  };
}

function makeSnapshot705030() {
  return {
    version: "PHASE_4_4_OPTION_A" as const,
    playerId: UUID_PLAYER,
    rootCeilingPct: "100.0000",
    chain: [
      {
        userId: UUID_1,
        username: "masteradmin",
        role: "MASTER_ADMIN" as UserRole,
        entitlementId: null,
        grantedPlSharePct: "100.0000",
        retainedDifferentialPct: "30.0000",
      },
      {
        userId: UUID_2,
        username: "master_a",
        role: "MASTER" as UserRole,
        entitlementId: "ent-m",
        grantedPlSharePct: "70.0000",
        retainedDifferentialPct: "20.0000",
      },
      {
        userId: UUID_3,
        username: "superagent_a",
        role: "SUPER_AGENT" as UserRole,
        entitlementId: "ent-sa",
        grantedPlSharePct: "50.0000",
        retainedDifferentialPct: "20.0000",
      },
      {
        userId: UUID_4,
        username: "agent_a",
        role: "AGENT" as UserRole,
        entitlementId: "ent-a",
        grantedPlSharePct: "30.0000",
        retainedDifferentialPct: "30.0000",
      },
    ],
    policyVersionIds: ["ent-m", "ent-sa", "ent-a"],
    snapshotHash: "sha256-test",
  };
}

describe("Phase 4.4 Unit Tests — Differential P&L Engine, Rounding, Symmetry & PLAYER RBAC", () => {
  beforeEach(() => {
    mockActorRef.current = null;
    mockRateLimitAllowed.current = true;
  });

  it("computes exact 70->50->30 differential P&L distribution for negative and positive Player Net P&L symmetrically", () => {
    const snap = makeSnapshot705030();

    // Case 1: Player loses 1000 Coins -> Upline pool +1000 Coins (300 / 200 / 200 / 300)
    const lossCalc = calculateDifferentialPlDistribution(snap.chain, new Decimal("-1000"));
    expect(lossCalc.uplinePoolAmount.toFixed(4)).toBe("1000.0000");
    expect(lossCalc.totalDistributed.toFixed(4)).toBe("1000.0000");
    expect(lossCalc.items.map((i) => i.retainedDifferentialPct.toFixed(2))).toEqual([
      "30.00",
      "20.00",
      "20.00",
      "30.00",
    ]);
    expect(lossCalc.items.map((i) => i.amount.toFixed(4))).toEqual([
      "300.0000",
      "200.0000",
      "200.0000",
      "300.0000",
    ]);

    // Case 2: Player wins 1000 Coins -> Upline pool -1000 Coins (-300 / -200 / -200 / -300)
    const winCalc = calculateDifferentialPlDistribution(snap.chain, new Decimal("1000"));
    expect(winCalc.uplinePoolAmount.toFixed(4)).toBe("-1000.0000");
    expect(winCalc.totalDistributed.toFixed(4)).toBe("-1000.0000");
    expect(winCalc.items.map((i) => i.amount.toFixed(4))).toEqual([
      "-300.0000",
      "-200.0000",
      "-200.0000",
      "-300.0000",
    ]);

    // Strict symmetry check: amount(+X) === -amount(-X)
    for (let idx = 0; idx < lossCalc.items.length; idx++) {
      expect(winCalc.items[idx]!.amount.eq(lossCalc.items[idx]!.amount.negated())).toBe(true);
    }

    // Case 3: Zero Player Net P&L -> Zero transfers
    const zeroCalc = calculateDifferentialPlDistribution(snap.chain, new Decimal("0"));
    expect(zeroCalc.uplinePoolAmount.toFixed(4)).toBe("0.0000");
    expect(zeroCalc.totalDistributed.toFixed(4)).toBe("0.0000");
    expect(zeroCalc.items.every((i) => i.amount.eq(0))).toBe(true);
  });

  it("assigns deterministic 4-decimal rounding residual to MASTER_ADMIN so SUM(amounts) === -playerNetPl strictly", () => {
    const snap = {
      version: "PHASE_4_4_OPTION_A" as const,
      playerId: UUID_PLAYER,
      rootCeilingPct: "100.0000",
      chain: [
        {
          userId: UUID_1,
          username: "masteradmin",
          role: "MASTER_ADMIN" as UserRole,
          entitlementId: null,
          grantedPlSharePct: "100.0000",
          retainedDifferentialPct: "33.3334",
        },
        {
          userId: UUID_2,
          username: "master_a",
          role: "MASTER" as UserRole,
          entitlementId: "e1",
          grantedPlSharePct: "66.6666",
          retainedDifferentialPct: "33.3333",
        },
        {
          userId: UUID_3,
          username: "superagent_a",
          role: "SUPER_AGENT" as UserRole,
          entitlementId: "e2",
          grantedPlSharePct: "33.3333",
          retainedDifferentialPct: "33.3333",
        },
        {
          userId: UUID_4,
          username: "agent_a",
          role: "AGENT" as UserRole,
          entitlementId: "e3",
          grantedPlSharePct: "0.0000",
          retainedDifferentialPct: "0.0000",
        },
      ],
      policyVersionIds: ["e1", "e2", "e3"],
      snapshotHash: "sha256-rounding",
    };

    const res = calculateDifferentialPlDistribution(snap.chain, new Decimal("-10.01"));
    expect(res.uplinePoolAmount.toFixed(4)).toBe("10.0100");
    expect(res.totalDistributed.toFixed(4)).toBe("10.0100");
    const manualSum = res.items.reduce((acc, i) => acc.plus(i.amount), new Decimal(0));
    expect(manualSum.eq(new Decimal("10.0100"))).toBe(true);
  });

  it("rejects legacy CLIENT role with 400 in POST /api/v1/users and enforces Phase 4.4 API RBAC", async () => {
    mockActorRef.current = makeActor("AGENT", UUID_4);
    const legacyRes = await usersPost(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "legacy_client_try",
          fullName: "Legacy Client",
          password: "StrongPassword123!",
          confirmPassword: "StrongPassword123!",
          role: "CLIENT",
        }),
      })
    );
    expect(legacyRes.status).toBe(400);

    // Unauthenticated -> 401
    mockActorRef.current = null;
    expect((await marketsGet(new Request("http://localhost/api/v1/markets"))).status).toBe(401);
    expect((await betsGet(new Request("http://localhost/api/v1/bets"))).status).toBe(401);
    expect((await plReportGet(new Request("http://localhost/api/v1/reports/pl"))).status).toBe(401);

    // Non-MASTER_ADMIN blocked from creating or settling markets (403)
    mockActorRef.current = makeActor("MASTER", UUID_2);
    expect(
      (
        await marketsPost(
          new Request("http://localhost/api/v1/markets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sportOrCategory: "Cricket", eventName: "IND vs AUS", marketType: "MATCH" }),
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await marketSettlePost(
          new Request(`http://localhost/api/v1/markets/${UUID_MARKET}/settle`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": "k1" },
            body: JSON.stringify({ settlementKey: "s1", declaredResult: "IND" }),
          }),
          { params: Promise.resolve({ marketId: UUID_MARKET }) }
        )
      ).status
    ).toBe(403);

    // Non-PLAYER blocked from placing bets (403)
    mockActorRef.current = makeActor("AGENT", UUID_4);
    expect(
      (
        await betsPost(
          new Request("http://localhost/api/v1/bets", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": "k2" },
            body: JSON.stringify({
              marketId: UUID_MARKET,
              selection: "India",
              side: "BACK",
              oddsOrRun: "2.00",
              stake: "100",
            }),
          })
        )
      ).status
    ).toBe(403);

    // PLAYER blocked from viewing P&L settlement hierarchy reports (403)
    mockActorRef.current = makeActor("PLAYER", UUID_PLAYER);
    expect((await plReportGet(new Request("http://localhost/api/v1/reports/pl"))).status).toBe(403);
  });
});
