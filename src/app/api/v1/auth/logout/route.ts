import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import {
  clearSessionCookie,
  extractRequestMeta,
  getAuthenticatedActor,
  revokeSessionById,
} from "@/server/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);
  const actor = await getAuthenticatedActor();

  if (actor) {
    await revokeSessionById(actor.sessionId, actor.userId);
    await recordAuditLog(prisma, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "AUTH_LOGOUT",
      targetType: "SESSION",
      targetId: actor.sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  }

  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  return response;
}
