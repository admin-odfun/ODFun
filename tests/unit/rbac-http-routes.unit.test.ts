import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "@prisma/client";
import type { AuthenticatedActor } from "@/server/auth/session";

const mockActorRef: { current: AuthenticatedActor | null } = { current: null };
const mockHierarchyPath = vi.fn();
const mockUserFindUnique = vi.fn();
const mockUserFindMany = vi.fn();
const mockUserCount = vi.fn();

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...actual,
    getAuthenticatedActor: vi.fn(async () => mockActorRef.current),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    userHierarchyPath: {
      findUnique: (...args: unknown[]) => mockHierarchyPath(...args),
      findMany: vi.fn(async () => []),
    },
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
      findMany: (...args: unknown[]) => mockUserFindMany(...args),
      count: (...args: unknown[]) => mockUserCount(...args),
    },
    auditLog: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => ({})),
    },
  },
}));

import { GET as usersGet, POST as usersPost } from "@/app/api/v1/users/route";
import { GET as userDetailGet } from "@/app/api/v1/users/[userId]/route";
import { PATCH as userStatusPatch } from "@/app/api/v1/users/[userId]/status/route";
import { GET as hierarchyTreeGet } from "@/app/api/v1/hierarchy/tree/route";
import { GET as auditLogsGet } from "@/app/api/v1/audit-logs/route";

function makeActor(role: UserRole, userId = `user-${role.toLowerCase()}`): AuthenticatedActor {
  return {
    sessionId: "sess-1",
    userId,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@odfun.local`,
    fullName: role,
    role,
    status: "ACTIVE",
    preferredLocale: "hi-en",
    parentId: role === "MASTER_ADMIN" ? null : "parent-1",
  };
}

describe("HTTP RBAC & Cross-Branch 401/403 Route Tests (All 6 Roles)", () => {
  beforeEach(() => {
    mockActorRef.current = null;
    mockHierarchyPath.mockReset();
    mockUserFindUnique.mockReset();
    mockUserFindMany.mockReset();
    mockUserCount.mockReset();
  });

  it("returns 401 Unauthorized on all protected endpoints when unauthenticated", async () => {
    const req = new Request("http://localhost/api/v1/users");
    expect((await usersGet(req)).status).toBe(401);
    expect((await hierarchyTreeGet(req)).status).toBe(401);
    expect((await auditLogsGet(req)).status).toBe(401);
    expect(
      (await userDetailGet(req, { params: Promise.resolve({ userId: "target-1" }) })).status
    ).toBe(401);
  });

  it("returns 403 Forbidden for CLIENT leaf role on user creation, listing, status update, and tree endpoints", async () => {
    mockActorRef.current = makeActor("CLIENT");

    const getRes = await usersGet(new Request("http://localhost/api/v1/users"));
    expect(getRes.status).toBe(403);

    const postRes = await usersPost(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "illegal_child",
          fullName: "Illegal",
          password: "StrongPass123!",
          role: "CLIENT",
        }),
      })
    );
    expect(postRes.status).toBe(403);

    const treeRes = await hierarchyTreeGet(new Request("http://localhost/api/v1/hierarchy/tree"));
    expect(treeRes.status).toBe(403);

    const patchRes = await userStatusPatch(
      new Request("http://localhost/api/v1/users/other-1/status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "SUSPENDED" }),
      }),
      { params: Promise.resolve({ userId: "other-1" }) }
    );
    expect(patchRes.status).toBe(403);
  });

  it.each<[UserRole, UserRole]>([
    ["MASTER_ADMIN", "MASTER_ADMIN"],
    ["MASTER_ADMIN", "MASTER"],
    ["SUB_ADMIN", "SUB_ADMIN"],
    ["SUB_ADMIN", "AGENT"],
    ["MASTER", "SUB_ADMIN"],
    ["MASTER", "CLIENT"],
    ["SUPER_AGENT", "MASTER"],
    ["SUPER_AGENT", "CLIENT"],
    ["AGENT", "AGENT"],
    ["AGENT", "SUPER_AGENT"],
  ])("blocks privilege escalation or skipped role: %s cannot create %s (HTTP 403)", async (actorRole, targetRole) => {
    mockActorRef.current = makeActor(actorRole);
    const res = await usersPost(
      new Request("http://localhost/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "bad_role_user",
          fullName: "Bad Role User",
          password: "StrongPass123!",
          role: targetRole,
        }),
      })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe("ROLE_ESCALATION_FORBIDDEN");
  });

  it.each<UserRole>(["SUB_ADMIN", "MASTER", "SUPER_AGENT", "AGENT"])(
    "returns 403 BRANCH_FORBIDDEN when %s attempts cross-branch read or status mutation",
    async (role) => {
      mockActorRef.current = makeActor(role);
      mockHierarchyPath.mockResolvedValue(null); // Not a descendant

      const viewRes = await userDetailGet(
        new Request("http://localhost/api/v1/users/sibling-branch-user"),
        { params: Promise.resolve({ userId: "sibling-branch-user" }) }
      );
      expect(viewRes.status).toBe(403);
      expect((await viewRes.json()).error.code).toBe("BRANCH_FORBIDDEN");

      const patchRes = await userStatusPatch(
        new Request("http://localhost/api/v1/users/sibling-branch-user/status", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "LOCKED" }),
        }),
        { params: Promise.resolve({ userId: "sibling-branch-user" }) }
      );
      expect(patchRes.status).toBe(403);
      expect((await patchRes.json()).error.code).toBe("BRANCH_FORBIDDEN");
    }
  );
});
