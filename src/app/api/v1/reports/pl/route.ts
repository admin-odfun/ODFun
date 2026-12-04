import { NextResponse } from "next/server";
import { z } from "zod";
import { queryPlSettlementReportForActor } from "@/server/finance/bet-pl-settlement.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const plReportQuerySchema = z.object({
  playerId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);

  const parsed = plReportQuerySchema.safeParse({
    playerId: searchParams.get("playerId") || undefined,
    limit: searchParams.get("limit") || 30,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid P&L report query parameters.",
      "P&L रिपोर्ट पैरामीटर अमान्य हैं।",
      meta.requestId
    );
  }

  try {
    const report = await queryPlSettlementReportForActor(actor, parsed.data);
    return NextResponse.json(report);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
