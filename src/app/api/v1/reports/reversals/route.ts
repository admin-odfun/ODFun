import { NextResponse } from "next/server";
import { toFinanceHttpError } from "@/server/finance/errors";
import { queryReversalReportForActor } from "@/server/finance/reports.service";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);
  try {
    const data = await queryReversalReportForActor(actor, {
      userId: searchParams.get("userId") || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      page: Number(searchParams.get("page") || 1),
      limit: Number(searchParams.get("limit") || 25),
    });
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
