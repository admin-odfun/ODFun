import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!guard.ok) return guard.response;

  const actor = guard.ctx.actor;

  const nodes =
    actor.role === "MASTER_ADMIN"
      ? await prisma.user.findMany({
          where: { isArchived: false },
          orderBy: [{ role: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            username: true,
            fullName: true,
            role: true,
            status: true,
            parentId: true,
          },
        })
      : await prisma.userHierarchyPath
          .findMany({
            where: { ancestorId: actor.userId, descendant: { isArchived: false } },
            orderBy: [{ depth: "asc" }],
            include: {
              descendant: {
                select: {
                  id: true,
                  username: true,
                  fullName: true,
                  role: true,
                  status: true,
                  parentId: true,
                },
              },
            },
          })
          .then((rows) => rows.map((r) => ({ ...r.descendant, depth: r.depth })));

  return NextResponse.json({
    rootUserId: actor.userId,
    nodes,
  });
}
