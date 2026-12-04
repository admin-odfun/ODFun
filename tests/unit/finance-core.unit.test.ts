import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import type { UserRole } from "@prisma/client";
import type { AuthenticatedActor } from "@/server/auth/session";
import { LedgerImbalanceError, FinanceValidationError } from "@/server/finance/errors";
import { parsePositiveMoney } from "@/server/finance/money";
import { validateBalancedPostingLines } from "@/server/finance/ledger.service";
import { formatCoins, formatCoinsWithUnit } from "@/components/finance/format-helpers";

const mockActorRef: { current: AuthenticatedActor | null } = { current: null };
const mockRateLimitAllowed = { current: true };
const mockTransactionFn = vi.fn();
const mockIdempotencyFindUnique = vi.fn();
const mockHierarchyPathFindUnique = vi.fn();
const mockHierarchyPathFindMany = vi.fn();
const mockUserFindUnique = vi.fn();
const mockLedgerGroupBy = vi.fn();
const mockLedgerFindMany = vi.fn();
const mockLedgerCount = vi.fn();
const mockCoinAllocationFindMany = vi.fn();
const mockCoinAllocationCount = vi.fn();
const mockCoinAllocationFindUnique = vi.fn();
const mockReconciliationFindMany = vi.fn();
const mockQueryRaw = vi.fn();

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
    $queryRaw: (...args: unknown[]) => mockQueryRaw(...args),
    idempotencyRecord: {
      findUnique: (...args: unknown[]) => mockIdempotencyFindUnique(...args),
    },
    userHierarchyPath: {
      findUnique: (...args: unknown[]) => mockHierarchyPathFindUnique(...args),
      findMany: (...args: unknown[]) => mockHierarchyPathFindMany(...args),
    },
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
      findMany: vi.fn(async () => []),
    },
    ledgerEntry: {
      groupBy: (...args: unknown[]) => mockLedgerGroupBy(...args),
      findMany: (...args: unknown[]) => mockLedgerFindMany(...args),
      count: (...args: unknown[]) => mockLedgerCount(...args),
    },
    coinAllocation: {
      findMany: (...args: unknown[]) => mockCoinAllocationFindMany(...args),
      count: (...args: unknown[]) => mockCoinAllocationCount(...args),
      findUnique: (...args: unknown[]) => mockCoinAllocationFindUnique(...args),
    },
    reconciliationRun: {
      findMany: (...args: unknown[]) => mockReconciliationFindMany(...args),
    },
  },
}));

import { GET as walletGet } from "@/app/api/v1/wallet/route";
import { GET as walletUserGet } from "@/app/api/v1/wallet/[userId]/route";
import { GET as walletTxGet } from "@/app/api/v1/wallet/transactions/route";
import { POST as coinsAllocatePost } from "@/app/api/v1/coins/allocate/route";
import { GET as coinsAllocationsGet } from "@/app/api/v1/coins/allocations/route";
import { GET as coinsAllocationDetailGet } from "@/app/api/v1/coins/allocations/[allocationId]/route";
import { GET as ledgerEntriesGet } from "@/app/api/v1/ledger/entries/route";
import { GET as ledgerTxDetailGet } from "@/app/api/v1/ledger/transactions/[transactionId]/route";
import { POST as ledgerReversalPost } from "@/app/api/v1/ledger/reversals/route";
import { GET as reconGet } from "@/app/api/v1/reports/reconciliation/route";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

function makeActor(role: UserRole, userId = UUID_1): AuthenticatedActor {
  return {
    sessionId: "sess-1",
    userId,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@odfun.local`,
    fullName: role,
    role,
    status: "ACTIVE",
    preferredLocale: "hi-en",
    parentId: role === "MASTER_ADMIN" ? null : UUID_2,
  };
}

describe("Phase 4.0 Unit Tests — Money Precision, Ledger Invariants & Financial RBAC Routes", () => {
  beforeEach(() => {
    mockActorRef.current = null;
    mockRateLimitAllowed.current = true;
    mockTransactionFn.mockReset();
    mockIdempotencyFindUnique.mockReset();
    mockHierarchyPathFindUnique.mockReset();
    mockHierarchyPathFindMany.mockReset();
    mockUserFindUnique.mockReset();
    mockLedgerGroupBy.mockReset();
    mockLedgerFindMany.mockReset();
    mockLedgerCount.mockReset();
    mockCoinAllocationFindMany.mockReset();
    mockCoinAllocationCount.mockReset();
    mockCoinAllocationFindUnique.mockReset();
    mockReconciliationFindMany.mockReset();
    mockQueryRaw.mockReset();
  });

  describe("Decimal Money Parsing & Formatting", () => {
    it("parses exact positive decimals without float drift and rejects invalid amounts", () => {
      const a = parsePositiveMoney("0.1");
      const b = parsePositiveMoney("0.2");
      expect(a.plus(b).toFixed(4)).toBe("0.3000");
      expect(parsePositiveMoney("50000.1234").toFixed(4)).toBe("50000.1234");
      expect(parsePositiveMoney(250).toFixed(4)).toBe("250.0000");

      for (const bad of ["0", "-10", "1.12345", "1e5", "abc", "", NaN, -1]) {
        expect(() => parsePositiveMoney(bad)).toThrow(FinanceValidationError);
      }
    });

    it("formats Indian coin comma groups accurately as string without currency symbols", () => {
      expect(formatCoins("1000000.0000", 2)).toBe("10,00,000.00");
      expect(formatCoins("2500.5", 2)).toBe("2,500.50");
      expect(formatCoins("-125000.75", 2)).toBe("-1,25,000.75");
      expect(formatCoinsWithUnit("2500.5", 2)).toBe("2,500.50 Coins");
    });
  });

  describe("Double-Entry Ledger Balance Invariants", () => {
    it("accepts balanced DEBIT == CREDIT postings and rejects imbalances or invalid lines", () => {
      const balanced = validateBalancedPostingLines([
        {
          accountScope: "USER",
          accountUserId: UUID_1,
          direction: "DEBIT",
          bucket: "COINS",
          amount: new Decimal("500.0000"),
          bucketBalanceAfter: new Decimal("500.0000"),
        },
        {
          accountScope: "USER",
          accountUserId: UUID_2,
          direction: "CREDIT",
          bucket: "COINS",
          amount: new Decimal("500.0000"),
          bucketBalanceAfter: new Decimal("500.0000"),
        },
      ]);
      expect(balanced.totalDebit.toFixed(4)).toBe("500.0000");
      expect(balanced.totalCredit.toFixed(4)).toBe("500.0000");

      expect(() =>
        validateBalancedPostingLines([
          {
            accountScope: "USER",
            accountUserId: UUID_1,
            direction: "DEBIT",
            bucket: "COINS",
            amount: new Decimal("500.0000"),
            bucketBalanceAfter: new Decimal("100.0000"),
          },
          {
            accountScope: "USER",
            accountUserId: UUID_2,
            direction: "CREDIT",
            bucket: "COINS",
            amount: new Decimal("499.9999"),
            bucketBalanceAfter: new Decimal("499.9999"),
          },
        ])
      ).toThrow(LedgerImbalanceError);

      expect(() =>
        validateBalancedPostingLines([
          {
            accountScope: "SYSTEM_TREASURY",
            accountUserId: UUID_1,
            direction: "DEBIT",
            bucket: "COINS",
            amount: new Decimal("100"),
            bucketBalanceAfter: new Decimal("0"),
          },
          {
            accountScope: "USER",
            accountUserId: UUID_2,
            direction: "CREDIT",
            bucket: "COINS",
            amount: new Decimal("100"),
            bucketBalanceAfter: new Decimal("100"),
          },
        ])
      ).toThrow(LedgerImbalanceError);
    });
  });

  describe("Financial API HTTP Auth & RBAC Matrix", () => {
    it("returns 401 Unauthorized on all Phase 4.0 financial endpoints when unauthenticated", async () => {
      const req = new Request("http://localhost/api/v1/wallet");
      expect((await walletGet(req)).status).toBe(401);
      expect(
        (await walletUserGet(req, { params: Promise.resolve({ userId: UUID_2 }) })).status
      ).toBe(401);
      expect((await walletTxGet(req)).status).toBe(401);
      expect((await coinsAllocatePost(req)).status).toBe(401);
      expect((await coinsAllocationsGet(req)).status).toBe(401);
      expect(
        (await coinsAllocationDetailGet(req, { params: Promise.resolve({ allocationId: UUID_3 }) }))
          .status
      ).toBe(401);
      expect((await ledgerEntriesGet(req)).status).toBe(401);
      expect(
        (await ledgerTxDetailGet(req, { params: Promise.resolve({ transactionId: UUID_3 }) }))
          .status
      ).toBe(401);
      expect((await ledgerReversalPost(req)).status).toBe(401);
      expect((await reconGet(req)).status).toBe(401);
    });

    it("enforces role permissions: CLIENT blocked from /coins/allocate, non-MASTER_ADMIN blocked from reversals & reconciliation", async () => {
      mockActorRef.current = makeActor("CLIENT");
      const clientAllocRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "k1" },
          body: JSON.stringify({ targetUserId: UUID_2, amount: "100" }),
        })
      );
      expect(clientAllocRes.status).toBe(403);

      mockActorRef.current = makeActor("SUB_ADMIN");
      const subAdminRevRes = await ledgerReversalPost(
        new Request("http://localhost/api/v1/ledger/reversals", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "k2" },
          body: JSON.stringify({ transactionId: UUID_3, reason: "test reversal" }),
        })
      );
      expect(subAdminRevRes.status).toBe(403);

      const subAdminReconRes = await reconGet(
        new Request("http://localhost/api/v1/reports/reconciliation")
      );
      expect(subAdminReconRes.status).toBe(403);
    });

    it("blocks cross-branch wallet & ledger lookups with 403 BRANCH_FORBIDDEN", async () => {
      mockActorRef.current = makeActor("SUB_ADMIN", UUID_1);
      mockHierarchyPathFindUnique.mockResolvedValueOnce(null);

      const res = await walletUserGet(
        new Request(`http://localhost/api/v1/wallet/${UUID_3}`),
        { params: Promise.resolve({ userId: UUID_3 }) }
      );
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error.code).toBe("BRANCH_FORBIDDEN");
    });

    it("requires Idempotency-Key and rejects self-transfer or idempotency conflicts", async () => {
      mockActorRef.current = makeActor("MASTER_ADMIN", UUID_1);

      const missingKeyRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetUserId: UUID_2, amount: "100" }),
        })
      );
      expect(missingKeyRes.status).toBe(400);

      const selfTransferRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "self-1" },
          body: JSON.stringify({ targetUserId: UUID_1, amount: "100" }),
        })
      );
      expect(selfTransferRes.status).toBe(403);

      // Replay with same key & matching hash returns cached body without hitting $transaction
      const { hashRequestPayload } = await import("@/server/finance/money");
      const matchingHash = hashRequestPayload({
        targetUserId: UUID_2,
        amount: "100.0000",
        direction: "ALLOCATE",
        remarks: null,
      });

      mockIdempotencyFindUnique.mockResolvedValueOnce({
        requestHash: matchingHash,
        responseStatus: 201,
        responseBody: { allocation: { id: "alloc-cached", transactionRef: "TXN-COIN-CACHED" } },
        expiresAt: new Date(Date.now() + 60_000),
      });

      const replayRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "idem-replay" },
          body: JSON.stringify({ targetUserId: UUID_2, amount: "100" }),
        })
      );
      expect(replayRes.status).toBe(201);
      expect(replayRes.headers.get("X-Idempotency-Replayed")).toBe("true");
      expect(mockTransactionFn).not.toHaveBeenCalled();

      // Same key with mismatched amount returns 409 IDEMPOTENCY_CONFLICT
      mockIdempotencyFindUnique.mockResolvedValueOnce({
        requestHash: matchingHash,
        responseStatus: 201,
        responseBody: { allocation: { id: "alloc-cached" } },
        expiresAt: new Date(Date.now() + 60_000),
      });

      const conflictRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "idem-replay" },
          body: JSON.stringify({ targetUserId: UUID_2, amount: "250" }),
        })
      );
      expect(conflictRes.status).toBe(409);
      const conflictBody = await conflictRes.json();
      expect(conflictBody.error.code).toBe("IDEMPOTENCY_CONFLICT");
    });

    it("enforces Q1 safeguard blocking RECLAIM until stakeholder confirmation and computes Wallet metrics accurately", async () => {
      mockActorRef.current = makeActor("MASTER_ADMIN", UUID_1);

      const reclaimRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "reclaim-q1" },
          body: JSON.stringify({ targetUserId: UUID_2, amount: "100", direction: "RECLAIM" }),
        })
      );
      expect(reclaimRes.status).toBe(400);
      const reclaimJson = await reclaimRes.json();
      expect(reclaimJson.error.code).toBe("RECLAIM_PENDING_CONFIRMATION");

      // Wallet summary computes opening + received - allocated === creditTotal - debitTotal === availableBalance
      mockUserFindUnique.mockResolvedValueOnce({
        id: UUID_1,
        username: "subadmin_a",
        fullName: "Sub Admin Alpha",
        role: "SUB_ADMIN",
        status: "ACTIVE",
        account: {
          availableCoins: new Decimal("40000.0000"),
          walletBalance: new Decimal("0.0000"),
          exposureLocked: new Decimal("0.0000"),
          version: BigInt(2),
          updatedAt: new Date("2026-12-04T00:00:00.000Z"),
        },
      });
      mockLedgerGroupBy.mockResolvedValueOnce([
        { direction: "CREDIT", category: "OPENING_BALANCE", _sum: { amount: new Decimal("10000.0000") } },
        { direction: "CREDIT", category: "COIN_ALLOCATION", _sum: { amount: new Decimal("50000.0000") } },
        { direction: "DEBIT", category: "COIN_ALLOCATION", _sum: { amount: new Decimal("20000.0000") } },
      ]);

      const walletRes = await walletGet(new Request("http://localhost/api/v1/wallet"));
      expect(walletRes.status).toBe(200);
      const walletJson = await walletRes.json();
      expect(walletJson.wallet.openingBalance).toBe("10000.0000");
      expect(walletJson.wallet.coinsReceived).toBe("50000.0000");
      expect(walletJson.wallet.coinsAllocated).toBe("20000.0000");
      expect(walletJson.wallet.creditTotal).toBe("60000.0000");
      expect(walletJson.wallet.debitTotal).toBe("20000.0000");
      expect(walletJson.wallet.availableBalance).toBe("40000.0000");
      expect(walletJson.wallet.isBalanced).toBe(true);
    });

    it("rejects zero/negative amounts, skip-level direct-child violations, duplicate reversals, and reversal-of-reversal via HTTP routes", async () => {
      mockActorRef.current = makeActor("SUB_ADMIN", UUID_1);

      for (const badAmount of ["0", "-500", -10]) {
        const res = await coinsAllocatePost(
          new Request("http://localhost/api/v1/coins/allocate", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": `bad-${badAmount}` },
            body: JSON.stringify({ targetUserId: UUID_2, amount: badAmount }),
          })
        );
        expect(res.status).toBe(400);
      }

      // Skip-level child (SUB_ADMIN trying to allocate to AGENT) rejected inside tx
      mockIdempotencyFindUnique.mockResolvedValueOnce(null);
      mockTransactionFn.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          user: {
            findUnique: vi
              .fn()
              .mockResolvedValueOnce({
                id: UUID_1,
                username: "sub_a",
                fullName: "Sub A",
                role: "SUB_ADMIN",
                status: "ACTIVE",
              })
              .mockResolvedValueOnce({
                id: UUID_2,
                username: "agent_a",
                fullName: "Agent A",
                role: "AGENT",
                parentId: UUID_3,
                status: "ACTIVE",
              }),
          },
        })
      );

      const skipLevelRes = await coinsAllocatePost(
        new Request("http://localhost/api/v1/coins/allocate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "skip-1" },
          body: JSON.stringify({ targetUserId: UUID_2, amount: "100" }),
        })
      );
      expect(skipLevelRes.status).toBe(403);
      expect((await skipLevelRes.json()).error.code).toBe("NOT_DIRECT_CHILD");

      // Duplicate reversal (ALREADY_REVERSED -> 409) & reversing a REVERSAL (400)
      mockActorRef.current = makeActor("MASTER_ADMIN", UUID_1);
      mockIdempotencyFindUnique.mockResolvedValueOnce(null);
      mockTransactionFn.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $queryRaw: vi.fn().mockResolvedValueOnce([{ id: UUID_3 }]),
          financialTransaction: {
            findUniqueOrThrow: vi.fn().mockResolvedValueOnce({
              id: UUID_3,
              status: "REVERSED",
              category: "COIN_ALLOCATION",
              reversedByTransaction: { id: UUID_2, transactionRef: "TXN-REV-1" },
              ledgerEntries: [],
            }),
          },
        })
      );

      const dupRevRes = await ledgerReversalPost(
        new Request("http://localhost/api/v1/ledger/reversals", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "rev-dup-1" },
          body: JSON.stringify({ transactionId: UUID_3, reason: "Duplicate attempt" }),
        })
      );
      expect(dupRevRes.status).toBe(409);
      expect((await dupRevRes.json()).error.code).toBe("ALREADY_REVERSED");

      mockIdempotencyFindUnique.mockResolvedValueOnce(null);
      mockTransactionFn.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $queryRaw: vi.fn().mockResolvedValueOnce([{ id: UUID_3 }]),
          financialTransaction: {
            findUniqueOrThrow: vi.fn().mockResolvedValueOnce({
              id: UUID_3,
              status: "POSTED",
              category: "REVERSAL",
              reversedByTransaction: null,
              ledgerEntries: [],
            }),
          },
        })
      );

      const revOfRevRes = await ledgerReversalPost(
        new Request("http://localhost/api/v1/ledger/reversals", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": "rev-rev-1" },
          body: JSON.stringify({ transactionId: UUID_3, reason: "Reversal of reversal" }),
        })
      );
      expect(revOfRevRes.status).toBe(400);
      expect((await revOfRevRes.json()).error.code).toBe("CANNOT_REVERSE_REVERSAL");
    });
  });
});
