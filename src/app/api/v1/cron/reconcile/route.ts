import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyCronBearerToken } from "@/server/auth/cron";
import { toFinanceHttpError } from "@/server/finance/errors";
import { auditParentPlAllocations } from "@/server/finance/pl-share.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

export async function POST(request: Request): Promise<NextResponse> {
  const cronAuthorized = verifyCronBearerToken(
    request.headers.get("authorization"),
    process.env.CRON_SECRET
  );

  if (!cronAuthorized) {
    const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
    if (!auth.ok) {
      return jsonError(
        401,
        "CRON_UNAUTHORIZED",
        "Valid CRON_SECRET bearer token or MASTER_ADMIN session is required.",
        "मान्य CRON_SECRET टोकन या MASTER_ADMIN लॉग-इन आवश्यक है।",
        "cron-auth"
      );
    }
  }

  try {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [recon, plAudit, deletedIdempotency, deletedSessions] = await Promise.all([
      runReconciliationCheck({ persistRun: true }),
      auditParentPlAllocations(),
      prisma.idempotencyRecord.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      prisma.authSession.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: thirtyDaysAgo } },
            { revokedAt: { lt: thirtyDaysAgo } },
          ],
        },
      }),
    ]);

    return NextResponse.json({
      ok: recon.status === "PASS" && plAudit.status === "COMPLIANT",
      reconciliation: {
        runId: recon.runId,
        status: recon.status,
        discrepanciesCount: recon.discrepanciesCount,
      },
      plAudit: {
        status: plAudit.status,
        checkedParents: plAudit.checkedParents,
        exceptionCount: plAudit.exceptions.length,
      },
      cleanup: {
        expiredIdempotencyRemoved: deletedIdempotency.count,
        staleSessionsRemoved: deletedSessions.count,
      },
      executedAt: now.toISOString(),
    });
  } catch (err) {
    return toFinanceHttpError(err, "cron-reconcile");
  }
}
