import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuthGuard, requireViewTargetGuard } from "@/server/rbac/guards";
import { ROLE_LEVEL } from "@/server/rbac/hierarchy";

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> }
): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const { userId } = await context.params;
  const denied = await requireViewTargetGuard(guard.ctx.actor, userId, guard.ctx.meta.requestId);
  if (denied) return denied;

  const actorLevel = ROLE_LEVEL[guard.ctx.actor.role];

  const paths = await prisma.userHierarchyPath.findMany({
    where: { descendantId: userId },
    orderBy: { depth: "desc" },
    include: {
      ancestor: {
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
        },
      },
    },
  });

  // Never expose ancestors above the authenticated actor's own level
  const scopedAncestors = paths
    .filter((p) => ROLE_LEVEL[p.ancestor.role] >= actorLevel)
    .map((p) => ({
      ...p.ancestor,
      depth: p.depth,
    }));

  return NextResponse.json({
    targetUserId: userId,
    ancestors: scopedAncestors,
  });
}
