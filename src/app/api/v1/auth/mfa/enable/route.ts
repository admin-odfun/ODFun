import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { enableTotpMfa } from "@/server/auth/mfa";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const enableSchema = z.object({
  code: z.string().trim().min(6).max(12),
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

  const parsed = enableSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Provide a valid 6-digit TOTP code.",
      "कृपया सही 6-अंकीय TOTP कोड डालें।",
      guard.ctx.meta.requestId
    );
  }

  const res = await enableTotpMfa(guard.ctx.actor.userId, guard.ctx.actor.username, parsed.data.code);
  if (!res.enabled) {
    return jsonError(
      400,
      "MFA_ENABLE_FAILED",
      res.error ?? "Failed to enable MFA.",
      "2FA सक्रिय नहीं हो सका। कोड जांचें।",
      guard.ctx.meta.requestId
    );
  }

  await recordAuditLog(prisma, {
    actorUserId: guard.ctx.actor.userId,
    actorRole: guard.ctx.actor.role,
    action: "MFA_ENABLED",
    targetType: "USER",
    targetId: guard.ctx.actor.userId,
    ipAddress: guard.ctx.meta.ipAddress,
    userAgent: guard.ctx.meta.userAgent,
    requestId: guard.ctx.meta.requestId,
  });

  return NextResponse.json({
    enabled: true,
    backupCodes: res.backupCodes,
  });
}
