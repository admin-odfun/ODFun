import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedActor } from "@/server/auth/session";
import { parsePlSharePercentage } from "@/server/finance/pl-share.service";
import { DIRECT_CHILD_ROLE, ROLE_DASHBOARD_PATH, ROLE_LEVEL } from "@/server/rbac/hierarchy";

const UUID_ADMIN = "11111111-1111-4111-8111-111111111111";
const UUID_MASTER = "22222222-2222-4222-8222-222222222222";
const UUID_SUPER = "33333333-3333-4333-8333-333333333333";
const UUID_AGENT = "44444444-4444-4444-8444-444444444444";
const UUID_AGENT_B = "55555555-5555-4555-8555-555555555555";
const UUID_AGENT_C = "66666666-6666-4666-8666-666666666666";

type MockPoolChild = { id: string; plSharePct: string };

function queueShareTx(opts: {
  actor: { id: string; username: string; role: UserRole; status?: string; isArchived?: boolean };
  target: {
    id: string;
    username: string;
    fullName?: string;
    role: UserRole;
    parentId: string | null;
    status?: string;
    isArchived?: boolean;
  };
  actorCapPct?: string;
  actorChildren?: MockPoolChild[];
  targetDownline?: MockPoolChild[];
  currentTargetEnt?: { id?: string; plSharePct: string } | null;
}) {
  const actorChildrenRows = (opts.actorChildren ?? []).map((c) => ({
    id: c.id,
    entitlements: [{ plSharePct: c.plSharePct }],
  }));
  const targetDownlineRows = (opts.targetDownline ?? []).map((c) => ({
    id: c.id,
    entitlements: [{ plSharePct: c.plSharePct }],
  }));

  mockTransactionFn.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      $queryRaw: vi.fn().mockResolvedValue([]),
      userHierarchyPath: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ status: "ACTIVE", isArchived: false, ...opts.actor })
          .mockResolvedValueOnce({
            fullName: opts.target.username,
            status: "ACTIVE",
            isArchived: false,
            ...opts.target,
          }),
        findMany: vi
          .fn()
          .mockResolvedValueOnce(actorChildrenRows)
          .mockResolvedValueOnce(targetDownlineRows),
      },
      userEntitlement: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(opts.actorCapPct !== undefined ? { plSharePct: opts.actorCapPct } : null)
          .mockResolvedValueOnce(
            opts.currentTargetEnt === undefined ? { id: "prev-ent", plSharePct: "0.0000" } : opts.currentTargetEnt
          ),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({
          id: "new-ent",
          effectiveFrom: new Date("2026-12-04T00:00:00Z"),
        }),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({ id: "audit-1" }),
      },
    })
  );
}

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
    expect(roles).toEqual(["MASTER_ADMIN", "MASTER", "SUPER_AGENT", "AGENT", "PLAYER"]);
    expect(roles).not.toContain("SUB_ADMIN");
    expect(roles).not.toContain("CLIENT");
    expect(ROLE_LEVEL.MASTER_ADMIN).toBe(0);
    expect(ROLE_LEVEL.MASTER).toBe(1);
    expect(DIRECT_CHILD_ROLE.MASTER_ADMIN).toBe("MASTER");
    expect(DIRECT_CHILD_ROLE.MASTER).toBe("SUPER_AGENT");
    expect(DIRECT_CHILD_ROLE.SUPER_AGENT).toBe("AGENT");
    expect(DIRECT_CHILD_ROLE.AGENT).toBe("PLAYER");
    expect(DIRECT_CHILD_ROLE.PLAYER).toBeNull();
    expect(Object.keys(ROLE_DASHBOARD_PATH)).not.toContain("SUB_ADMIN");
    expect(Object.keys(ROLE_DASHBOARD_PATH)).not.toContain("CLIENT");
  });

  it("rejects SUB_ADMIN and legacy CLIENT in POST /api/v1/users Zod validation cleanly with 400", async () => {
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

  it("blocks AGENT and PLAYER from configuring P&L sharing and enforces parent cap <= grant", async () => {
    mockActorRef.current = makeActor("PLAYER", UUID_SUPER);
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
    queueShareTx({
      actor: { id: UUID_MASTER, username: "master_a", role: "MASTER" },
      target: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT", parentId: UUID_MASTER },
      actorCapPct: "35.0000",
      actorChildren: [{ id: UUID_SUPER, plSharePct: "0.0000" }],
    });

    const exceedCapRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_SUPER}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "50" }),
      }),
      { params: Promise.resolve({ userId: UUID_SUPER }) }
    );
    expect(exceedCapRes.status).toBe(422);
    expect((await exceedCapRes.json()).error.code).toBe("PL_CAP_EXCEEDED");
  });

  it("Phase 4.3.1: validates SUPER_AGENT 50% cap numerical matrix (49, 40, 30, 25, 50 allowed; 51, 70 -> 422)", async () => {
    mockActorRef.current = makeActor("SUPER_AGENT", UUID_SUPER);

    for (const validPct of ["49", "40", "30", "25", "50"]) {
      queueShareTx({
        actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
        target: { id: UUID_AGENT, username: "agent_a", role: "AGENT", parentId: UUID_SUPER },
        actorCapPct: "50.0000",
        actorChildren: [{ id: UUID_AGENT, plSharePct: "40.0000" }],
      });

      const res = await sharePatch(
        new Request(`http://localhost/api/v1/shares/${UUID_AGENT}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plSharePct: validPct, reason: `Valid cap check ${validPct}%` }),
        }),
        { params: Promise.resolve({ userId: UUID_AGENT }) }
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.plSharePct).toBe(Number(validPct).toFixed(2));
    }

    for (const invalidPct of ["51", "70"]) {
      queueShareTx({
        actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
        target: { id: UUID_AGENT, username: "agent_a", role: "AGENT", parentId: UUID_SUPER },
        actorCapPct: "50.0000",
        actorChildren: [{ id: UUID_AGENT, plSharePct: "40.0000" }],
      });

      const res = await sharePatch(
        new Request(`http://localhost/api/v1/shares/${UUID_AGENT}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plSharePct: invalidPct }),
        }),
        { params: Promise.resolve({ userId: UUID_AGENT }) }
      );
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("PL_CAP_EXCEEDED");
    }
  });

  it("Phase 4.3.1 & 4.3.2: blocks self-edit (403), parent/ancestor edit (403), skip-level (403), and cumulative downline reduction (422 DOWNLINE_TOTAL_EXCEEDS_NEW_CAP)", async () => {
    // 1. Self-edit attempt -> 403 SELF_PL_EDIT_FORBIDDEN
    mockActorRef.current = makeActor("MASTER", UUID_MASTER);
    const selfRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_MASTER}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "80" }),
      }),
      { params: Promise.resolve({ userId: UUID_MASTER }) }
    );
    expect(selfRes.status).toBe(403);
    expect((await selfRes.json()).error.code).toBe("SELF_PL_EDIT_FORBIDDEN");

    // 2. Child attempting to edit parent/ancestor -> 403 NOT_DIRECT_CHILD
    mockActorRef.current = makeActor("SUPER_AGENT", UUID_SUPER);
    queueShareTx({
      actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
      target: { id: UUID_MASTER, username: "master_a", role: "MASTER", parentId: UUID_ADMIN },
    });
    const parentRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_MASTER}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "80" }),
      }),
      { params: Promise.resolve({ userId: UUID_MASTER }) }
    );
    expect(parentRes.status).toBe(403);
    expect((await parentRes.json()).error.code).toBe("NOT_DIRECT_CHILD");

    // 3. Skip-level MASTER_ADMIN -> AGENT -> 403 NOT_DIRECT_CHILD
    mockActorRef.current = makeActor("MASTER_ADMIN", UUID_ADMIN);
    queueShareTx({
      actor: { id: UUID_ADMIN, username: "master_admin", role: "MASTER_ADMIN" },
      target: { id: UUID_AGENT, username: "agent_a", role: "AGENT", parentId: UUID_SUPER },
    });
    const skipRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "20" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT }) }
    );
    expect(skipRes.status).toBe(403);
    expect((await skipRes.json()).error.code).toBe("NOT_DIRECT_CHILD");

    // 4. Example C: Parent MASTER reducing SUPER_AGENT (50% -> 40%) while agents total 30+15+5 = 50% -> 422 DOWNLINE_TOTAL_EXCEEDS_NEW_CAP
    mockActorRef.current = makeActor("MASTER", UUID_MASTER);
    queueShareTx({
      actor: { id: UUID_MASTER, username: "master_a", role: "MASTER" },
      target: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT", parentId: UUID_MASTER },
      actorCapPct: "70.0000",
      actorChildren: [{ id: UUID_SUPER, plSharePct: "50.0000" }],
      targetDownline: [
        { id: UUID_AGENT, plSharePct: "30.0000" },
        { id: UUID_AGENT_B, plSharePct: "15.0000" },
        { id: UUID_AGENT_C, plSharePct: "5.0000" },
      ],
    });
    const downlineRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_SUPER}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "40" }),
      }),
      { params: Promise.resolve({ userId: UUID_SUPER }) }
    );
    expect(downlineRes.status).toBe(422);
    expect((await downlineRes.json()).error.code).toBe("DOWNLINE_TOTAL_EXCEEDS_NEW_CAP");
  });

  it("Phase 4.3.2: enforces cumulative downline allocation pool (Examples A & B), updates existing child, Decimal precision & A2 remediation", async () => {
    // Example A: SUPER_AGENT has 50%; AGENT A = 30%, AGENT B = 15% (45% used, 5% free)
    // Requesting AGENT C = 5% reaches exact 100% of 50% pool; requesting 6% rejects 422 PL_CAP_EXCEEDED
    mockActorRef.current = makeActor("SUPER_AGENT", UUID_SUPER);
    queueShareTx({
      actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
      target: { id: UUID_AGENT_C, username: "agent_c", role: "AGENT", parentId: UUID_SUPER },
      actorCapPct: "50.0000",
      actorChildren: [
        { id: UUID_AGENT, plSharePct: "30.0000" },
        { id: UUID_AGENT_B, plSharePct: "15.0000" },
        { id: UUID_AGENT_C, plSharePct: "0.0000" },
      ],
    });
    const exAValid = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT_C}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "5", reason: "Example A exact remaining 5%" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT_C }) }
    );
    expect(exAValid.status).toBe(200);
    const exABody = await exAValid.json();
    expect(exABody.previousAggregateAllocatedPct).toBe("45.00");
    expect(exABody.newAggregateAllocatedPct).toBe("50.00");
    expect(exABody.remainingCapacityPct).toBe("0.00");

    queueShareTx({
      actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
      target: { id: UUID_AGENT_C, username: "agent_c", role: "AGENT", parentId: UUID_SUPER },
      actorCapPct: "50.0000",
      actorChildren: [
        { id: UUID_AGENT, plSharePct: "30.0000" },
        { id: UUID_AGENT_B, plSharePct: "15.0000" },
        { id: UUID_AGENT_C, plSharePct: "0.0000" },
      ],
    });
    const exAInvalid = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT_C}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "6" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT_C }) }
    );
    expect(exAInvalid.status).toBe(422);
    expect((await exAInvalid.json()).error.code).toBe("PL_CAP_EXCEEDED");

    // Updating existing child excludes child's previous 30% first: AGENT A 30 -> 35 with AGENT B 15 = 50% valid
    queueShareTx({
      actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
      target: { id: UUID_AGENT, username: "agent_a", role: "AGENT", parentId: UUID_SUPER },
      actorCapPct: "50.0000",
      actorChildren: [
        { id: UUID_AGENT, plSharePct: "30.0000" },
        { id: UUID_AGENT_B, plSharePct: "15.0000" },
      ],
    });
    const updateExistingRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "35" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT }) }
    );
    expect(updateExistingRes.status).toBe(200);
    expect((await updateExistingRes.json()).newAggregateAllocatedPct).toBe("50.00");

    // Example B: MASTER has 70%; SA A = 40%, SA B = 20% -> SA C = 10% valid; 11% rejected
    mockActorRef.current = makeActor("MASTER", UUID_MASTER);
    queueShareTx({
      actor: { id: UUID_MASTER, username: "master_a", role: "MASTER" },
      target: { id: UUID_AGENT_C, username: "super_c", role: "SUPER_AGENT", parentId: UUID_MASTER },
      actorCapPct: "70.0000",
      actorChildren: [
        { id: UUID_AGENT, plSharePct: "40.0000" },
        { id: UUID_AGENT_B, plSharePct: "20.0000" },
        { id: UUID_AGENT_C, plSharePct: "0.0000" },
      ],
    });
    const exBValid = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT_C}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "10" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT_C }) }
    );
    expect(exBValid.status).toBe(200);
    expect((await exBValid.json()).remainingCapacityPct).toBe("0.00");

    // Exact Decimal precision: 33.3333 + 33.3333 + 33.3334 = 100.0000 (allowed under MASTER_ADMIN 100%), +0.0001 overflows
    mockActorRef.current = makeActor("MASTER_ADMIN", UUID_ADMIN);
    queueShareTx({
      actor: { id: UUID_ADMIN, username: "masteradmin", role: "MASTER_ADMIN" },
      target: { id: UUID_AGENT_C, username: "master_c", role: "MASTER", parentId: UUID_ADMIN },
      actorChildren: [
        { id: UUID_MASTER, plSharePct: "33.3333" },
        { id: UUID_AGENT_B, plSharePct: "33.3333" },
        { id: UUID_AGENT_C, plSharePct: "0.0000" },
      ],
    });
    const exactDecRes = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT_C}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "33.3334" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT_C }) }
    );
    expect(exactDecRes.status).toBe(200);
    expect((await exactDecRes.json()).remainingCapacityPct).toBe("0.00");

    queueShareTx({
      actor: { id: UUID_ADMIN, username: "masteradmin", role: "MASTER_ADMIN" },
      target: { id: UUID_AGENT_C, username: "master_c", role: "MASTER", parentId: UUID_ADMIN },
      actorChildren: [
        { id: UUID_MASTER, plSharePct: "33.3333" },
        { id: UUID_AGENT_B, plSharePct: "33.3333" },
        { id: UUID_AGENT_C, plSharePct: "33.3334" },
      ],
    });
    const tinyOverflow = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT_C}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "33.3335" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT_C }) }
    );
    expect(tinyOverflow.status).toBe(422);
    expect((await tinyOverflow.json()).error.code).toBe("PL_CAP_EXCEEDED");

    // Confirmed A2 behavior: legacy over-allocated parent (60% sum on 50% cap) allows downward reduction (30 -> 10) but blocks increase (30 -> 35)
    mockActorRef.current = makeActor("SUPER_AGENT", UUID_SUPER);
    queueShareTx({
      actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
      target: { id: UUID_AGENT, username: "agent_a", role: "AGENT", parentId: UUID_SUPER },
      actorCapPct: "50.0000",
      actorChildren: [
        { id: UUID_AGENT, plSharePct: "30.0000" },
        { id: UUID_AGENT_B, plSharePct: "30.0000" },
      ],
    });
    const remediationReduce = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "10", reason: "Remediate over-allocation" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT }) }
    );
    expect(remediationReduce.status).toBe(200);
    expect((await remediationReduce.json()).newAggregateAllocatedPct).toBe("40.00");

    queueShareTx({
      actor: { id: UUID_SUPER, username: "superagent_a", role: "SUPER_AGENT" },
      target: { id: UUID_AGENT, username: "agent_a", role: "AGENT", parentId: UUID_SUPER },
      actorCapPct: "50.0000",
      actorChildren: [
        { id: UUID_AGENT, plSharePct: "30.0000" },
        { id: UUID_AGENT_B, plSharePct: "30.0000" },
      ],
    });
    const remediationIncreaseBlocked = await sharePatch(
      new Request(`http://localhost/api/v1/shares/${UUID_AGENT}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "35" }),
      }),
      { params: Promise.resolve({ userId: UUID_AGENT }) }
    );
    expect(remediationIncreaseBlocked.status).toBe(422);
    expect((await remediationIncreaseBlocked.json()).error.code).toBe("PL_CAP_EXCEEDED");
  });
});
