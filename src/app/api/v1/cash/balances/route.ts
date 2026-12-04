import { NextResponse } from "next/server";
import { z } from "zod";
import { getCashSummaryForActor } from "@/server/finance/cash-transaction.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const balancesQuerySchema = z.object({
  userId: z.string().uuid().optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);
  const parsed = balancesQuerySchema.safeParse({
    userId: searchParams.get("userId") || undefined,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid cash balances query.",
      "कैश बैलेंस पैरामीटर मान्य नहीं हैं।",
      meta.requestId
    );
  }

  try {
    const summary = await getCashSummaryForActor(actor, { userId: parsed.data.userId });
    return NextResponse.json({
      perspectiveUserId: summary.perspectiveUserId,
      grossCashReceived: summary.grossCashReceived,
      grossCashPaid: summary.grossCashPaid,
      netCashMovement: summary.netCashMovement,
      pairBalances: summary.pairBalances,
      statusModel: summary.statusModel,
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
