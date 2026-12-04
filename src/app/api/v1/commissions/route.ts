import { NextResponse } from "next/server";
import { getCommissionPolicyOverviewForActor } from "@/server/finance/commission-policy.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  try {
    const overview = await getCommissionPolicyOverviewForActor(actor);
    return NextResponse.json(overview);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
