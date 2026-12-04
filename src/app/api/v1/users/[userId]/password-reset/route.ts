import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { generateOpaqueToken, sha256Hex } from "@/server/auth/crypto-utils";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  jsonError,
  requireAuthGuard,
  requireManageTargetGuard,
} from "@/server/rbac/guards";

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

export async function POST(
  request: Request,
  context: { params: Promise<{ userId: string }> }
): Promise<NextResponse> {
  const guard = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!guard.ok) return guard.response;

  const { actor, meta } = guard.ctx;
  const { userId } = await context.params;

  const denied = await requireManageTargetGuard(actor, userId, meta.requestId);
  if (denied) return denied;

  const rl = await consumeRateLimit(`users:pwd_reset:${actor.userId}`, 15, 60);
  if (!rl.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many password reset requests. Retry after ${rl.retryAfterSeconds}s.`,
      `बहुत अधिक पासवर्ड रीसेट अनुरोध। ${rl.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
      meta.requestId
    );
  }

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, role: true, status: true, isArchived: true },
  });

  if (!target || target.isArchived) {
    return jsonError(
      404,
      "USER_NOT_FOUND",
      "Target user not found.",
      "यूज़र नहीं मिला।",
      meta.requestId
    );
  }

  if (target.status === "SUSPENDED" || target.status === "LOCKED") {
    return jsonError(
      422,
      "ACCOUNT_INACTIVE",
      `Cannot initiate password reset while account status is ${target.status}.`,
      `अकाउंट स्टेटस ${target.status} होने पर पासवर्ड रीसेट शुरू नहीं हो सकता।`,
      meta.requestId
    );
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: target.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    await tx.passwordResetToken.create({
      data: {
        userId: target.id,
        tokenHash,
        expiresAt,
      },
    });

    await recordAuditLog(tx, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "ADMIN_PASSWORD_RESET_INITIATED",
      targetType: "USER",
      targetId: target.id,
      afterState: {
        targetUsername: target.username,
        targetRole: target.role,
        expiresAt: expiresAt.toISOString(),
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });

  return NextResponse.json(
    {
      resetInitiated: true,
      targetUser: {
        id: target.id,
        username: target.username,
        role: target.role,
      },
      resetPath: `/reset-password?token=${rawToken}`,
      expiresAt: expiresAt.toISOString(),
    },
    { status: 201 }
  );
}
