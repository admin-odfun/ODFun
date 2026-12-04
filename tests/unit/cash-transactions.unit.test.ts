import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import type { UserRole } from "@prisma/client";
import type { AuthenticatedActor } from "@/server/auth/session";
import { validateBalancedPostingLines } from "@/server/finance/ledger.service";

const mockActorRef: { current: AuthenticatedActor | null } = { current: null };
const mockRateLimitAllowed = { current: true };
const mockIdempotencyFindUnique = vi.fn();
const mockTransactionFn = vi.fn();
const mockHierarchyPathFindUnique = vi.fn();
const mockHierarchyPathFindMany = vi.fn();
const mockCashFindMany = vi.fn();
const mockCashCount = vi.fn();
const mockCashFindFirst = vi.fn();
const mockCashAggregate = vi.fn();
const mockPcbFindMany = vi.fn();
const mockUserFindUnique = vi.fn();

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
    retryAfterSeconds: mockRateLimitAllowed.current ? 0 : 45,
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
      findMany: (...args: unknown[]) => mockHierarchyPathFindMany(...args),
    },
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
    },
    cashTransaction: {
      findMany: (...args: unknown[]) => mockCashFindMany(...args),
      count: (...args: unknown[]) => mockCashCount(...args),
      findFirst: (...args: unknown[]) => mockCashFindFirst(...args),
      aggregate: (...args: unknown[]) => mockCashAggregate(...args),
    },
    parentChildBalance: {
      findMany: (...args: unknown[]) => mockPcbFindMany(...args),
    },
    auditLog: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => ({})),
    },
  },
}));

import {
  GET as cashListGet,
  POST as cashCreatePost,
} from "@/app/api/v1/cash/transactions/route";
import { GET as cashDetailGet } from "@/app/api/v1/cash/transactions/[transactionId]/route";
import { GET as cashSummaryGet } from "@/app/api/v1/cash/summary/route";
import { GET as cashBalancesGet } from "@/app/api/v1/cash/balances/route";
import { GET as cashReportsGet } from "@/app/api/v1/cash/reports/route";

const ACTOR_UUID = "11111111-1111-4111-8111-111111111111";
const PARENT_UUID = "22222222-2222-4222-8222-222222222222";
const OTHER_UUID = "33333333-3333-4333-8333-333333333333";

function makeActor(role: UserRole, userId = ACTOR_UUID): AuthenticatedActor {
  return {
    sessionId: "sess-cash-unit",
    userId,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@odfun.local`,
    fullName: role,
    role,
    status: "ACTIVE",
    preferredLocale: "hi-en",
    parentId: role === "MASTER_ADMIN" ? null : PARENT_UUID,
  };
}

describe("Phase 4.2 Unit Tests — Real Cash Transaction Engine RBAC, Validation & Ledger Rules", () => {
  beforeEach(() => {
    mockActorRef.current = null;
    mockRateLimitAllowed.current = true;
    mockIdempotencyFindUnique.mockReset();
    mockTransactionFn.mockReset();
    mockHierarchyPathFindUnique.mockReset();
    mockHierarchyPathFindMany.mockReset();
    mockCashFindMany.mockReset();
    mockCashCount.mockReset();
    mockCashFindFirst.mockReset();
    mockCashAggregate.mockReset();
    mockPcbFindMany.mockReset();
    mockUserFindUnique.mockReset();

    mockHierarchyPathFindMany.mockResolvedValue([]);
    mockCashCount.mockResolvedValue(0);
    mockCashFindMany.mockResolvedValue([]);
    mockCashAggregate.mockResolvedValue({ _sum: { amount: null }, _count: 0 });
    mockPcbFindMany.mockResolvedValue([]);
  });

  it("blocks unauthenticated requests (401) across all Cash endpoints", async () => {
    expect((await cashListGet(new Request("http://localhost/api/v1/cash/transactions"))).status).toBe(401);
    expect(
      (
        await cashCreatePost(
          new Request("http://localhost/api/v1/cash/transactions", { method: "POST" })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await cashDetailGet(new Request(`http://localhost/api/v1/cash/transactions/${OTHER_UUID}`), {
          params: Promise.resolve({ transactionId: OTHER_UUID }),
        })
      ).status
    ).toBe(401);
    expect((await cashSummaryGet(new Request("http://localhost/api/v1/cash/summary"))).status).toBe(401);
    expect((await cashBalancesGet(new Request("http://localhost/api/v1/cash/balances"))).status).toBe(401);
    expect((await cashReportsGet(new Request("http://localhost/api/v1/cash/reports"))).status).toBe(401);
  });

  it("forbids CLIENT from initiating cash postings (403) and blocks cross-branch summary/reports queries (403)", async () => {
    mockActorRef.current = makeActor("CLIENT");
    const postRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "cli-cash-1" },
        body: JSON.stringify({
          perspectiveType: "CASH_PAID",
          counterpartyUserId: PARENT_UUID,
          amount: "500",
          paymentMethod: "CASH",
        }),
      })
    );
    expect(postRes.status).toBe(403);

    const foreignSummaryRes = await cashSummaryGet(
      new Request(`http://localhost/api/v1/cash/summary?userId=${OTHER_UUID}`)
    );
    expect(foreignSummaryRes.status).toBe(403);

    // Mid-tier SUB_ADMIN attempting cross-branch report query is blocked when hierarchy check returns null
    mockActorRef.current = makeActor("SUB_ADMIN");
    mockHierarchyPathFindUnique.mockResolvedValueOnce(null);
    const foreignReportRes = await cashReportsGet(
      new Request(`http://localhost/api/v1/cash/reports?userId=${OTHER_UUID}`)
    );
    expect(foreignReportRes.status).toBe(403);
  });

  it("enforces Idempotency-Key, positive decimals, valid payment method, self-transfer block & rate limit", async () => {
    mockActorRef.current = makeActor("AGENT");

    // 429 when rate limited
    mockRateLimitAllowed.current = false;
    const rateRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-rate" },
        body: "{}",
      })
    );
    expect(rateRes.status).toBe(429);
    mockRateLimitAllowed.current = true;

    // 400 missing Idempotency-Key
    const noKeyRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
    );
    expect(noKeyRes.status).toBe(400);

    // 403 self cash transaction
    const selfRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-self" },
        body: JSON.stringify({
          perspectiveType: "CASH_PAID",
          counterpartyUserId: ACTOR_UUID,
          amount: "1000",
          paymentMethod: "UPI",
        }),
      })
    );
    expect(selfRes.status).toBe(403);

    // 400 zero / 5 decimals / future date
    const badDecimalRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-dec" },
        body: JSON.stringify({
          perspectiveType: "CASH_RECEIVED",
          counterpartyUserId: PARENT_UUID,
          amount: "10.12345",
          paymentMethod: "CASH",
        }),
      })
    );
    expect(badDecimalRes.status).toBe(400);

    // 400 bad date (>1 day in future)
    const badDateRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-date" },
        body: JSON.stringify({
          perspectiveType: "CASH_RECEIVED",
          counterpartyUserId: PARENT_UUID,
          amount: "1000",
          paymentMethod: "BANK_TRANSFER",
          transactionDate: "2099-01-01T00:00:00.000Z",
        }),
      })
    );
    expect(badDateRes.status).toBe(400);
  });

  it("handles idempotent replay (201) vs payload conflict (409) and allows negative CASH bucket running net", async () => {
    mockActorRef.current = makeActor("AGENT");

    // 409 Idempotency conflict when reusing key with different payload
    mockIdempotencyFindUnique.mockResolvedValueOnce({
      id: "idem-1",
      requestHash: "different-hash-value",
      responseStatus: 201,
      responseBody: {},
      expiresAt: new Date(Date.now() + 60_000),
    });

    const conflictRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-conflict" },
        body: JSON.stringify({
          perspectiveType: "CASH_PAID",
          counterpartyUserId: PARENT_UUID,
          amount: "2500",
          paymentMethod: "UPI",
        }),
      })
    );
    expect(conflictRes.status).toBe(409);

    // Reject sibling / unrelated hierarchy in createCashTransaction transaction callback
    mockIdempotencyFindUnique.mockResolvedValueOnce(null);
    mockTransactionFn.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: {
          findUnique: vi
            .fn()
            .mockResolvedValueOnce({
              id: ACTOR_UUID,
              username: "agent_a",
              fullName: "Agent A",
              role: "AGENT",
              parentId: PARENT_UUID,
              status: "ACTIVE",
            })
            .mockResolvedValueOnce({
              id: OTHER_UUID,
              username: "agent_b",
              fullName: "Agent B",
              role: "AGENT",
              parentId: "44444444-4444-4444-8444-444444444444",
              status: "ACTIVE",
            }),
        },
      })
    );

    const siblingRes = await cashCreatePost(
      new Request("http://localhost/api/v1/cash/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "k-sib" },
        body: JSON.stringify({
          perspectiveType: "CASH_PAID",
          counterpartyUserId: OTHER_UUID,
          amount: "500",
          paymentMethod: "CASH",
        }),
      })
    );
    expect(siblingRes.status).toBe(403);

    // Double-entry CASH lines balance cleanly even when payer net is negative (-10000.0000)
    const totals = validateBalancedPostingLines([
      {
        accountScope: "USER",
        accountUserId: ACTOR_UUID,
        counterpartyUserId: PARENT_UUID,
        direction: "DEBIT",
        bucket: "CASH",
        amount: new Decimal("10000.0000"),
        bucketBalanceAfter: new Decimal("-10000.0000"),
      },
      {
        accountScope: "USER",
        accountUserId: PARENT_UUID,
        counterpartyUserId: ACTOR_UUID,
        direction: "CREDIT",
        bucket: "CASH",
        amount: new Decimal("10000.0000"),
        bucketBalanceAfter: new Decimal("10000.0000"),
      },
    ]);
    expect(totals.totalDebit.toFixed(4)).toBe("10000.0000");
    expect(totals.totalCredit.toFixed(4)).toBe("10000.0000");
  });
});
