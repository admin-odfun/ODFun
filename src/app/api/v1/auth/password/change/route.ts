import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import {
  hashPasswordArgon2id,
  passwordPolicySchema,
  verifyPasswordArgon2id,
} from "@/server/auth/password";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordPolicySchema,
    confirmNewPassword: z.string().min(1).max(128),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: "New password and confirmation do not match.",
    path: ["confirmNewPassword"],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "New password must be different from your current password.",
    path: ["newPassword"],
  });

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  const rl = await consumeRateLimit(`auth:pwd_change:${actor.userId}`, 10, 300);
  if (!rl.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many password change attempts. Retry after ${rl.retryAfterSeconds}s.`,
      `बहुत अधिक प्रयास। ${rl.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
      meta.requestId
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(
      400,
      "INVALID_JSON",
      "Invalid JSON body.",
      "गलत JSON अनुरोध।",
      meta.requestId
    );
  }

  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid password payload.",
      "पासवर्ड विवरण सही नहीं है।",
      meta.requestId
    );
  }

  const cred = await prisma.userCredential.findUnique({
    where: { userId: actor.userId },
    select: { passwordHash: true },
  });

  if (!cred) {
    return jsonError(
      404,
      "CREDENTIAL_NOT_FOUND",
      "Password credential not found.",
      "पासवर्ड क्रेडेंशियल नहीं मिला।",
      meta.requestId
    );
  }

  const valid = verifyPasswordArgon2id(parsed.data.currentPassword, cred.passwordHash);
  if (!valid) {
    return jsonError(
      401,
      "INVALID_CURRENT_PASSWORD",
      "Current password is incorrect.",
      "वर्तमान पासवर्ड गलत है।",
      meta.requestId
    );
  }

  const newHash = hashPasswordArgon2id(parsed.data.newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.userCredential.update({
      where: { userId: actor.userId },
      data: {
        passwordHash: newHash,
        mustChangePassword: false,
        passwordUpdatedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    await tx.authSession.updateMany({
      where: {
        userId: actor.userId,
        id: { not: actor.sessionId },
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    await recordAuditLog(tx, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "PASSWORD_CHANGED",
      targetType: "USER",
      targetId: actor.userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });

  return NextResponse.json({
    changed: true,
    mustChangePassword: false,
  });
}
