import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { jsonError, requireAuthGuard, requireViewTargetGuard } from "@/server/rbac/guards";

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> }
): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const { userId } = await context.params;
  const denied = await requireViewTargetGuard(guard.ctx.actor, userId, guard.ctx.meta.requestId);
  if (denied) return denied;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      email: true,
      phone: true,
      fullName: true,
      role: true,
      status: true,
      parentId: true,
      createdBy: true,
      preferredLocale: true,
      createdAt: true,
      parent: {
        select: { id: true, username: true, role: true },
      },
      creator: {
        select: { id: true, username: true, role: true },
      },
      credential: {
        select: {
          passwordUpdatedAt: true,
          mustChangePassword: true,
        },
      },
      account: {
        select: {
          availableCoins: true,
          allocatedCoinsTotal: true,
          walletBalance: true,
          exposureLocked: true,
        },
      },
      entitlements: {
        where: { effectiveTo: null },
        take: 1,
        select: {
          plSharePct: true,
          effectiveFrom: true,
        },
      },
    },
  });

  if (!user) {
    return jsonError(404, "USER_NOT_FOUND", "User not found.", "यूज़र नहीं मिला।", guard.ctx.meta.requestId);
  }

  return NextResponse.json({ user });
}
