import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { clearSessionCookie, revokeSessionById } from "@/server/auth/session";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const { sessionId } = await context.params;
  const revoked = await revokeSessionById(sessionId, guard.ctx.actor.userId);
  if (!revoked) {
    return jsonError(
      404,
      "SESSION_NOT_FOUND",
      "Active session not found.",
      "सक्रिय सेशन नहीं मिला।",
      guard.ctx.meta.requestId
    );
  }

  await recordAuditLog(prisma, {
    actorUserId: guard.ctx.actor.userId,
    actorRole: guard.ctx.actor.role,
    action: "AUTH_SESSION_REVOKED",
    targetType: "SESSION",
    targetId: sessionId,
    ipAddress: guard.ctx.meta.ipAddress,
    userAgent: guard.ctx.meta.userAgent,
    requestId: guard.ctx.meta.requestId,
  });

  const response = NextResponse.json({ revoked: true, sessionId });
  if (sessionId === guard.ctx.actor.sessionId) {
    clearSessionCookie(response);
  }
  return response;
}
