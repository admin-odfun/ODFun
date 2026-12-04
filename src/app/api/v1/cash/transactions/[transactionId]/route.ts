import { NextResponse } from "next/server";
import { getCashTransactionDetailForActor } from "@/server/finance/cash-transaction.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(
  request: Request,
  context: { params: Promise<{ transactionId: string }> }
) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { transactionId } = await context.params;

  try {
    const data = await getCashTransactionDetailForActor(actor, transactionId);
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
