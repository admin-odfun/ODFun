import { NextResponse } from "next/server";
import { toFinanceHttpError } from "@/server/finance/errors";
import { queryParentChildStatementForActor } from "@/server/finance/reports.service";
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
  const { searchParams } = new URL(request.url);
  try {
    const data = await queryParentChildStatementForActor(actor, {
      userId: searchParams.get("userId") || undefined,
      page: Number(searchParams.get("page") || 1),
      limit: Number(searchParams.get("limit") || 25),
    });
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
