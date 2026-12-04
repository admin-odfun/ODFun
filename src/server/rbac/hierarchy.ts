import type { UserRole, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { hashPasswordArgon2id } from "@/server/auth/password";
import { revokeAllUserSessions, type AuthenticatedActor, type RequestMeta } from "@/server/auth/session";

export const ROLE_LEVEL: Record<UserRole, number> = {
  MASTER_ADMIN: 0,
  MASTER: 1,
  SUPER_AGENT: 2,
  AGENT: 3,
  PLAYER: 4,
};

export const DIRECT_CHILD_ROLE: Record<UserRole, UserRole | null> = {
  MASTER_ADMIN: "MASTER",
  MASTER: "SUPER_AGENT",
  SUPER_AGENT: "AGENT",
  AGENT: "PLAYER",
  PLAYER: null,
};

export const ROLE_DASHBOARD_PATH: Record<UserRole, string> = {
  MASTER_ADMIN: "/admin/dashboard",
  MASTER: "/master/dashboard",
  SUPER_AGENT: "/super-agent/dashboard",
  AGENT: "/agent/dashboard",
  PLAYER: "/player/dashboard",
};

export function getAllowedChildRole(role: UserRole): UserRole | null {
  return DIRECT_CHILD_ROLE[role];
}

export async function isDescendantOf(ancestorId: string, targetUserId: string): Promise<boolean> {
  if (ancestorId === targetUserId) return false;
  const path = await prisma.userHierarchyPath.findUnique({
    where: {
      ancestorId_descendantId: {
        ancestorId,
        descendantId: targetUserId,
      },
    },
    select: { depth: true },
  });
  return Boolean(path && path.depth > 0);
}

export async function canViewTargetUser(actor: AuthenticatedActor, targetUserId: string): Promise<boolean> {
  if (actor.userId === targetUserId) return true;
  if (actor.role === "MASTER_ADMIN") return true;
  if (actor.role === "PLAYER") return false;
  return isDescendantOf(actor.userId, targetUserId);
}

export async function canManageTargetUser(actor: AuthenticatedActor, targetUserId: string): Promise<boolean> {
  if (actor.userId === targetUserId) return false;
  if (actor.role === "PLAYER") return false;
  if (actor.role === "MASTER_ADMIN") {
    const exists = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, isArchived: true },
    });
    return Boolean(exists && !exists.isArchived);
  }
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { isArchived: true },
  });
  if (!target || target.isArchived) return false;
  return isDescendantOf(actor.userId, targetUserId);
}

export interface CreateChildUserInput {
  username: string;
  email?: string | null;
  phone?: string | null;
  fullName: string;
  password: string;
  role: UserRole;
  preferredLocale?: "hi-en" | "en";
  mustChangePassword?: boolean;
}

export async function createDirectChildUser(
  actor: AuthenticatedActor,
  input: CreateChildUserInput,
  meta: RequestMeta
): Promise<{
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  parentId: string | null;
  mustChangePassword: boolean;
}> {
  const expectedChildRole = getAllowedChildRole(actor.role);
  if (!expectedChildRole || input.role !== expectedChildRole) {
    throw new HierarchyForbiddenError(
      `Role ${actor.role} can only create direct child role ${expectedChildRole ?? "NONE"}.`
    );
  }

  const normalizedUsername = input.username.trim().toLowerCase();
  const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
  const passwordHash = hashPasswordArgon2id(input.password);

  return prisma.$transaction(async (tx) => {
    const ancestorPaths = await tx.userHierarchyPath.findMany({
      where: { descendantId: actor.userId },
      select: { ancestorId: true, depth: true },
    });

    const created = await tx.user.create({
      data: {
        username: normalizedUsername,
        email: normalizedEmail,
        phone: input.phone ?? null,
        fullName: input.fullName.trim(),
        role: expectedChildRole,
        parentId: actor.userId,
        status: "ACTIVE",
        preferredLocale: input.preferredLocale ?? "hi-en",
        createdBy: actor.userId,
      },
      select: {
        id: true,
        username: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        parentId: true,
      },
    });

    const closureRows = [
      { ancestorId: created.id, descendantId: created.id, depth: 0 },
      ...ancestorPaths.map((p) => ({
        ancestorId: p.ancestorId,
        descendantId: created.id,
        depth: p.depth + 1,
      })),
    ];

    if (closureRows.length === 1) {
      // In case actor had no self path seeded externally, always link direct actor -> created
      closureRows.push({ ancestorId: actor.userId, descendantId: created.id, depth: 1 });
    }

    await tx.userHierarchyPath.createMany({
      data: closureRows,
      skipDuplicates: true,
    });

    await tx.userCredential.create({
      data: {
        userId: created.id,
        passwordHash,
        mustChangePassword: Boolean(input.mustChangePassword),
      },
    });

    await tx.account.create({
      data: {
        userId: created.id,
      },
    });

    await tx.userEntitlement.create({
      data: {
        userId: created.id,
        configuredBy: actor.userId,
      },
    });

    await tx.parentChildBalance.create({
      data: {
        parentUserId: actor.userId,
        childUserId: created.id,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "USER_CREATED",
      targetType: "USER",
      targetId: created.id,
      afterState: {
        username: created.username,
        role: created.role,
        parentId: created.parentId,
        status: created.status,
        mustChangePassword: Boolean(input.mustChangePassword),
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    return {
      ...created,
      mustChangePassword: Boolean(input.mustChangePassword),
    };
  });
}

export async function updateDescendantStatus(
  actor: AuthenticatedActor,
  targetUserId: string,
  newStatus: UserStatus,
  meta: RequestMeta
): Promise<{ id: string; status: UserStatus }> {
  const allowed = await canManageTargetUser(actor, targetUserId);
  if (!allowed) {
    throw new HierarchyForbiddenError("You are not authorized to manage this user.");
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, status: true, role: true },
  });

  if (!existing) {
    throw new HierarchyNotFoundError("Target user not found.");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.user.update({
      where: { id: targetUserId },
      data: { status: newStatus },
      select: { id: true, status: true },
    });

    await recordAuditLog(tx, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "USER_STATUS_UPDATED",
      targetType: "USER",
      targetId: targetUserId,
      beforeState: { status: existing.status },
      afterState: { status: res.status },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    return res;
  });

  if (newStatus === "SUSPENDED" || newStatus === "LOCKED") {
    await revokeAllUserSessions(targetUserId);
  }

  return updated;
}

export async function listAuthorizedDownlineUsers(
  actor: AuthenticatedActor,
  options: {
    search?: string;
    role?: UserRole;
    status?: UserStatus;
    page?: number;
    limit?: number;
  }
) {
  if (actor.role === "PLAYER") {
    throw new HierarchyForbiddenError("Players cannot list downline users.");
  }

  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  const skip = (page - 1) * limit;

  const searchFilter = options.search?.trim()
    ? {
        OR: [
          { username: { contains: options.search.trim(), mode: "insensitive" as const } },
          { fullName: { contains: options.search.trim(), mode: "insensitive" as const } },
        ],
      }
    : {};

  const whereClause =
    actor.role === "MASTER_ADMIN"
      ? {
          id: { not: actor.userId },
          isArchived: false,
          ...(options.role ? { role: options.role } : {}),
          ...(options.status ? { status: options.status } : {}),
          ...searchFilter,
        }
      : {
          isArchived: false,
          descendantPaths: {
            some: {
              ancestorId: actor.userId,
              depth: { gt: 0 },
            },
          },
          ...(options.role ? { role: options.role } : {}),
          ...(options.status ? { status: options.status } : {}),
          ...searchFilter,
        };

  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where: whereClause,
      skip,
      take: limit,
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        username: true,
        email: true,
        phone: true,
        fullName: true,
        role: true,
        status: true,
        parentId: true,
        createdBy: true,
        createdAt: true,
        parent: {
          select: { id: true, username: true, role: true },
        },
        creator: {
          select: { id: true, username: true, role: true },
        },
        credential: {
          select: { mustChangePassword: true, passwordUpdatedAt: true },
        },
      },
    }),
    prisma.user.count({ where: whereClause }),
  ]);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export class HierarchyForbiddenError extends Error {
  readonly statusCode = 403;
}

export class HierarchyNotFoundError extends Error {
  readonly statusCode = 404;
}
