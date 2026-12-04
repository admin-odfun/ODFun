import { NextResponse } from "next/server";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { getTransactionDetailForActor } from "@/server/finance/ledger.service";

export async function GET(
  request: Request,
  context: { params: Promise<{ transactionId: string }> }
) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { transactionId } = await context.params;

  if (!transactionId || transactionId.trim().length > 64) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Valid transaction ID or reference is required.",
      "मान्य ट्रांजैक्शन आईडी या रेफरेंस आवश्यक है।",
      meta.requestId
    );
  }

  try {
    const data = await getTransactionDetailForActor(actor, transactionId);
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
