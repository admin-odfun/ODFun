import { NextResponse } from "next/server";
import { hasVerifiedMfa } from "@/server/auth/mfa";
import { requireAuthGuard } from "@/server/rbac/guards";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const mfaEnabled = await hasVerifiedMfa(guard.ctx.actor.userId);
  return NextResponse.json({
    user: {
      id: guard.ctx.actor.userId,
      username: guard.ctx.actor.username,
      email: guard.ctx.actor.email,
      fullName: guard.ctx.actor.fullName,
      role: guard.ctx.actor.role,
      status: guard.ctx.actor.status,
      preferredLocale: guard.ctx.actor.preferredLocale,
      mfaEnabled,
      dashboardPath: ROLE_DASHBOARD_PATH[guard.ctx.actor.role],
    },
  });
}
