import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { generateOpaqueToken, sha256Hex } from "@/server/auth/crypto-utils";
import { hashPasswordArgon2id } from "@/server/auth/password";
import { revokeAllUserSessions, type RequestMeta } from "@/server/auth/session";

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

export async function createPasswordResetRequest(
  identifier: string,
  meta: RequestMeta
): Promise<{ tokenCreated: boolean; rawToken?: string; userId?: string }> {
  const normalized = identifier.trim().toLowerCase();
  const user = await prisma.user.findFirst({
    where: {
      OR: [{ username: normalized }, { email: normalized }],
      status: { in: ["ACTIVE", "BET_LOCKED"] },
    },
    select: { id: true },
  });

  if (!user) {
    // Caller must return a generic success response to prevent enumeration
    return { tokenCreated: false };
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: user.id,
      action: "PASSWORD_RESET_REQUESTED",
      targetType: "USER",
      targetId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });

  return { tokenCreated: true, rawToken, userId: user.id };
}

export async function completePasswordReset(
  rawToken: string,
  newPassword: string,
  meta: RequestMeta
): Promise<{ success: boolean; error?: string }> {
  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: {
      user: { select: { id: true, role: true, status: true } },
    },
  });

  if (!record || record.usedAt !== null || record.expiresAt <= new Date()) {
    return { success: false, error: "Reset token is invalid or expired." };
  }

  if (record.user.status === "SUSPENDED" || record.user.status === "LOCKED") {
    return { success: false, error: "Account is not eligible for password reset." };
  }

  const newHash = hashPasswordArgon2id(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });

    await tx.userCredential.upsert({
      where: { userId: record.userId },
      update: {
        passwordHash: newHash,
        passwordUpdatedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
      create: {
        userId: record.userId,
        passwordHash: newHash,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: record.userId,
      actorRole: record.user.role,
      action: "PASSWORD_RESET_COMPLETED",
      targetType: "USER",
      targetId: record.userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });

  await revokeAllUserSessions(record.userId);

  return { success: true };
}
