import { NextResponse } from "next/server";
import { MarketType, PLSettlementStatus } from "@prisma/client";
import { z } from "zod";
import { queryPlSettlementReportForActor } from "@/server/finance/bet-pl-settlement.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const plReportQuerySchema = z.object({
  playerId: z.string().uuid().optional(),
  marketType: z.nativeEnum(MarketType).optional(),
  status: z.nativeEnum(PLSettlementStatus).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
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
    marketType: searchParams.get("marketType") || undefined,
    status: searchParams.get("status") || undefined,
    from: searchParams.get("from") || undefined,
    to: searchParams.get("to") || undefined,
    page: searchParams.get("page") || 1,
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
