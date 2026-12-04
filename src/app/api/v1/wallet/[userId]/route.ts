import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { getWalletSummaryForActor } from "@/server/finance/wallet.service";

const paramsSchema = z.object({
  userId: z.string().uuid(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const resolvedParams = await context.params;
  const parsed = paramsSchema.safeParse(resolvedParams);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Valid userId UUID is required.",
      "मान्य यूज़र आईडी आवश्यक है।",
      meta.requestId
    );
  }

  try {
    const wallet = await getWalletSummaryForActor(actor, parsed.data.userId);
    return NextResponse.json({ wallet });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
