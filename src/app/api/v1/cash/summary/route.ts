import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getCashSummaryForActor,
  listAuthorizedCounterparties,
} from "@/server/finance/cash-transaction.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const summaryQuerySchema = z.object({
  userId: z.string().uuid().optional(),
  from: z.string().max(64).optional(),
  to: z.string().max(64).optional(),
  includeCounterparties: z.enum(["true", "false"]).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);

  const parsed = summaryQuerySchema.safeParse({
    userId: searchParams.get("userId") || undefined,
    from: searchParams.get("from") || undefined,
    to: searchParams.get("to") || undefined,
    includeCounterparties: searchParams.get("includeCounterparties") || undefined,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid cash summary query.",
      "कैश समरी पैरामीटर मान्य नहीं हैं।",
      meta.requestId
    );
  }

  try {
    const [summary, counterparties] = await Promise.all([
      getCashSummaryForActor(actor, {
        userId: parsed.data.userId,
        from: parsed.data.from,
        to: parsed.data.to,
      }),
      parsed.data.includeCounterparties === "true"
        ? listAuthorizedCounterparties(actor)
        : Promise.resolve(undefined),
    ]);

    return NextResponse.json({
      summary,
      ...(counterparties !== undefined ? { counterparties } : {}),
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
