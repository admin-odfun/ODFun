import { NextResponse } from "next/server";
import { toFinanceHttpError } from "@/server/finance/errors";
import {
  exportFinancialReportCsvForActor,
  type ExportableReportType,
} from "@/server/finance/reports.service";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const VALID_TYPES = new Set<ExportableReportType>([
  "parent-child",
  "reversals",
  "summary",
  "activity",
  "bets",
  "commissions",
  "pl",
  "ledger",
  "coins",
  "cash",
]);

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);
  const reportType = (searchParams.get("reportType") ?? "activity") as ExportableReportType;

  if (!VALID_TYPES.has(reportType)) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Invalid reportType for CSV export.",
      "CSV निर्यात के लिए अमान्य रिपोर्ट प्रकार।",
      meta.requestId
    );
  }

  const g = searchParams.get("granularity");
  const granularity = g === "WEEK" || g === "MONTH" ? g : "DAY";
  const ct = searchParams.get("commissionType");
  const commissionType = ct === "MATCH" || ct === "SESSION" || ct === "CASINO" ? ct : undefined;

  try {
    const { filename, csv } = await exportFinancialReportCsvForActor(actor, reportType, {
      userId: searchParams.get("userId") || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      granularity,
      commissionType,
    });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
