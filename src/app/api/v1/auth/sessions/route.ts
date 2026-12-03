import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const [sessions, loginHistory] = await Promise.all([
    prisma.authSession.findMany({
      where: {
        userId: guard.ctx.actor.userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastActiveAt: "desc" },
      select: {
        id: true,
        deviceName: true,
        ipAddress: true,
        lastActiveAt: true,
        createdAt: true,
        expiresAt: true,
      },
    }),
    prisma.loginHistory.findMany({
      where: { userId: guard.ctx.actor.userId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        authMethod: true,
        success: true,
        failureReason: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
      },
    }),
  ]);

  return NextResponse.json({
    sessions: sessions.map((s) => ({
      ...s,
      isCurrent: s.id === guard.ctx.actor.sessionId,
    })),
    loginHistory,
  });
}
