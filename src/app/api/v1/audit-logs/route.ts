import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const actor = guard.ctx.actor;
  const url = new URL(request.url);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? "25")));

  let whereClause = {};
  if (actor.role === "PLAYER") {
    whereClause = { actorUserId: actor.userId };
  } else if (actor.role !== "MASTER_ADMIN") {
    const branchIds = await prisma.userHierarchyPath
      .findMany({
        where: { ancestorId: actor.userId },
        select: { descendantId: true },
      })
      .then((rows) => rows.map((r) => r.descendantId));
    whereClause = {
      OR: [{ actorUserId: { in: branchIds } }, { targetId: { in: branchIds } }],
    };
  }

  const logs = await prisma.auditLog.findMany({
    where: whereClause,
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      actorUserId: true,
      actorRole: true,
      action: true,
      targetType: true,
      targetId: true,
      ipAddress: true,
      requestId: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ logs });
}
