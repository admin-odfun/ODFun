import { NextResponse } from "next/server";
import { toFinanceHttpError } from "@/server/finance/errors";
import { queryPeriodSummaryReportForActor } from "@/server/finance/reports.service";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);
  const g = searchParams.get("granularity");
  const granularity = g === "WEEK" || g === "MONTH" ? g : "DAY";

  try {
    const data = await queryPeriodSummaryReportForActor(actor, {
      granularity,
      userId: searchParams.get("userId") || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
