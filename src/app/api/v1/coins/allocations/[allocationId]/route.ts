import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { getCoinAllocationDetailForActor } from "@/server/finance/coin-allocation.service";

const paramsSchema = z.object({
  allocationId: z.string().uuid(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ allocationId: string }> }
) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const resolved = await context.params;
  const parsed = paramsSchema.safeParse(resolved);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Valid allocationId UUID is required.",
      "मान्य एलोकेशन आईडी आवश्यक है।",
      meta.requestId
    );
  }

  try {
    const data = await getCoinAllocationDetailForActor(actor, parsed.data.allocationId);
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
