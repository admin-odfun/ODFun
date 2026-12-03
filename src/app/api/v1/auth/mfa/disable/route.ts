import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { disableTotpMfa } from "@/server/auth/mfa";
import { verifyPasswordArgon2id } from "@/server/auth/password";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const disableSchema = z.object({
  currentPassword: z.string().min(1),
});

export async function POST(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", guard.ctx.meta.requestId);
  }

  const parsed = disableSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Current password is required to disable 2FA.",
      "2FA बंद करने के लिए वर्तमान Password आवश्यक है।",
      guard.ctx.meta.requestId
    );
  }

  const cred = await prisma.userCredential.findUnique({
    where: { userId: guard.ctx.actor.userId },
    select: { passwordHash: true },
  });

  if (!cred || !verifyPasswordArgon2id(parsed.data.currentPassword, cred.passwordHash)) {
    return jsonError(
      403,
      "INVALID_PASSWORD",
      "Current password is incorrect.",
      "वर्तमान Password गलत है।",
      guard.ctx.meta.requestId
    );
  }

  await disableTotpMfa(guard.ctx.actor.userId);
  await recordAuditLog(prisma, {
    actorUserId: guard.ctx.actor.userId,
    actorRole: guard.ctx.actor.role,
    action: "MFA_DISABLED",
    targetType: "USER",
    targetId: guard.ctx.actor.userId,
    ipAddress: guard.ctx.meta.ipAddress,
    userAgent: guard.ctx.meta.userAgent,
    requestId: guard.ctx.meta.requestId,
  });

  return NextResponse.json({ enabled: false });
}
