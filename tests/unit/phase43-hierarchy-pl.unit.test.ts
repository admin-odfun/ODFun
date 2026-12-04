import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedActor } from "@/server/auth/session";
import { parsePlSharePercentage } from "@/server/finance/pl-share.service";
import { DIRECT_CHILD_ROLE, ROLE_DASHBOARD_PATH, ROLE_LEVEL } from "@/server/rbac/hierarchy";

const UUID_ADMIN = "11111111-1111-4111-8111-111111111111";
const UUID_MASTER = "22222222-2222-4222-8222-222222222222";
const UUID_SUPER = "33333333-3333-4333-8333-333333333333";

const mockActorRef: { current: AuthenticatedActor | null } = { current: null };
const mockRateLimitAllowed = { current: true };
const mockTransactionFn = vi.fn();

vi.mock("@/server/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/server/auth/session")>(
    "@/server/auth/session"
  );
  return {
    ...actual,
    getAuthenticatedActor: vi.fn(async () => mockActorRef.current),
  };
});

vi.mock("@/server/auth/rate-limit", () => ({
  consumeRateLimit: vi.fn(async () => ({
    allowed: mockRateLimitAllowed.current,
    remaining: 10,
    retryAfterSeconds: 30,
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: (...args: unknown[]) => mockTransactionFn(...args),
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    userEntitlement: {
      findFirst: vi.fn(),
    },
    userHierarchyPath: {
      findUnique: vi.fn(),
    },
    auditLog: {
      findMany: vi.fn(),
    },
  },
}));

import { POST as usersPost } from "@/app/api/v1/users/route";
import { PATCH as sharePatch, GET as shareDetailGet } from "@/app/api/v1/shares/[userId]/route";
import { GET as sharesGet } from "@/app/api/v1/shares/route";

function makeActor(role: UserRole, userId = UUID_ADMIN): AuthenticatedActor {
  return {
    sessionId: "sess-43",
    userId,
    username: role.toLowerCase(),
    email: null,
    fullName: role,
    role,
    status: "ACTIVE",
    preferredLocale: "hi-en",
    parentId: role === "MASTER_ADMIN" ? null : UUID_ADMIN,
  };
}

describe("Phase 4.3 Unit Tests — 5-Tier Hierarchy & Configurable P&L Sharing", () => {
  beforeEach(() => {
    mockActorRef.current = null;
    mockRateLimitAllowed.current = true;
    mockTransactionFn.mockReset();
  });

  it("excludes SUB_ADMIN completely from Prisma UserRole enum and hierarchy constants", () => {
    const roles = Object.values(UserRole) as string[];
    expect(roles).toEqual(["MASTER_ADMIN", "MASTER", "SUPER_AGENT", "AGENT", "CLIENT"]);
    expect(roles).not.toContain("SUB_ADMIN");
    expect(ROLE_LEVEL.MASTER_ADMIN).toBe(0);
    expect(ROLE_LEVEL.MASTER).toBe(1);
    expect(DIRECT_CHILD_ROLE.MASTER_ADMIN).toBe("MASTER");
    expect(DIRECT_CHILD_ROLE.MASTER).toBe("SUPER_AGENT");
    expect(DIRECT_CHILD_ROLE.SUPER_AGENT).toBe("AGENT");
    expect(DIRECT_CHILD_ROLE.AGENT).toBe("CLIENT");
    expect(DIRECT_CHILD_ROLE.CLIENT).toBeNull();
    expect(Object.keys(ROLE_DASHBOARD_PATH)).not.toContain("SUB_ADMIN");
  });

  it("rejects SUB_ADMIN in POST /api/v1/users Zod validation cleanly with 400", async () => {
    mockActorRef.current = makeActor("MASTER_ADMIN", UUID_ADMIN);

    const res = await usersPost(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "legacy_attempt",
          fullName: "Legacy Sub Admin",
          password: "StrongPassword123!",
          confirmPassword: "StrongPassword123!",
          role: "SUB_ADMIN",
        }),
      })
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");
  });

  it("validates P&L share percentages cleanly (0..100 up to 4 decimals, rejects negatives/overflow)", () => {
    expect(parsePlSharePercentage("0").toFixed(2)).toBe("0.00");
    expect(parsePlSharePercentage("65.25").toFixed(4)).toBe("65.2500");
    expect(parsePlSharePercentage(100).toFixed(2)).toBe("100.00");

    for (const bad of ["-1", "100.01", "105", "abc", "12.12345", -5, 150]) {
      expect(() => parsePlSharePercentage(bad)).toThrow();
    }
  });

  it("blocks AGENT and CLIENT from configuring P&L sharing and enforces parent cap <= grant", async () => {
    mockActorRef.current = makeActor("CLIENT", UUID_SUPER);
    expect((await sharesGet(new Request("http://localhost/api/v1/shares"))).status).toBe(403);
    expect(
      (
        await shareDetailGet(new Request(`http://localhost/api/v1/shares/${UUID_MASTER}`), {
          params: Promise.resolve({ userId: UUID_MASTER }),
        })
      ).status
    ).toBe(403);

    mockActorRef.current = makeActor("AGENT", UUID_SUPER);
    const agentPatchRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_MASTER}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "10" }),
      }),
      { params: Promise.resolve({ userId: UUID_MASTER }) }
    );
    expect(agentPatchRes.status).toBe(403);

    // Parent MASTER with 35% cap attempting to grant 50% to direct SUPER_AGENT gets 422 PL_CAP_EXCEEDED
    mockActorRef.current = makeActor("MASTER", UUID_MASTER);
    mockTransactionFn.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        $queryRaw: vi.fn().mockResolvedValue([]),
        user: {
          findUnique: vi
            .fn()
            .mockResolvedValueOnce({
              id: UUID_MASTER,
              username: "master_a",
              role: "MASTER",
              status: "ACTIVE",
              isArchived: false,
            })
            .mockResolvedValueOnce({
              id: UUID_SUPER,
              username: "superagent_a",
              fullName: "Super A",
              role: "SUPER_AGENT",
              parentId: UUID_MASTER,
              status: "ACTIVE",
              isArchived: false,
            }),
          findMany: vi.fn().mockResolvedValue([]),
        },
        userEntitlement: {
          findFirst: vi.fn().mockResolvedValueOnce({ plSharePct: "35.0000" }),
        },
      })
    );

    const exceedCapRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_SUPER}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "50" }),
      }),
      { params: Promise.resolve({ userId: UUID_SUPER }) }
    );
    expect(exceedCapRes.status).toBe(422);
    const exceedJson = await exceedCapRes.json();
    expect(exceedJson.error.code).toBe("PL_CAP_EXCEEDED");
  });
});
