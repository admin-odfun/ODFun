import { NextResponse } from "next/server";
import { setupTotpMfa } from "@/server/auth/mfa";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function POST(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  const setup = await setupTotpMfa(guard.ctx.actor.userId, guard.ctx.actor.username);
  return NextResponse.json({
    factorId: setup.factorId,
    manualSecret: setup.manualSecret,
    otpauthUri: setup.otpauthUri,
    qrDataUrl: setup.qrDataUrl,
  });
}
