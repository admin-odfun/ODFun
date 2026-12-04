import { NextResponse } from "next/server";
import { requireAuthGuard } from "@/server/rbac/guards";
import { recordAuditLog } from "@/server/audit/audit.service";
import { prisma } from "@/lib/prisma";
import { toFinanceHttpError } from "@/server/finance/errors";
import {
  listRecentReconciliationRuns,
  runReconciliationCheck,
} from "@/server/finance/reconciliation.service";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { meta } = auth.ctx;
  const url = new URL(request.url);
  const persist = url.searchParams.get("persist") === "true";

  try {
    const [latestCheck, recentRuns] = await Promise.all([
      runReconciliationCheck({ persistRun: persist }),
      listRecentReconciliationRuns(10),
    ]);

    return NextResponse.json({
      reconciliation: latestCheck,
      recentRuns,
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}

export async function POST(request: Request) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  try {
    const result = await runReconciliationCheck({ persistRun: true });
    await recordAuditLog(prisma, {
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "RECONCILIATION_RUN_EXECUTED",
      targetType: "RECONCILIATION_RUN",
      targetId: result.runId,
      afterState: {
        status: result.status,
        discrepanciesCount: result.discrepanciesCount,
        treasuryNetIssued: result.summary.treasuryNetIssued,
        totalUserHoldings: result.summary.totalUserHoldings,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    const recentRuns = await listRecentReconciliationRuns(10);
    return NextResponse.json(
      { reconciliation: result, recentRuns },
      { status: 201 }
    );
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
