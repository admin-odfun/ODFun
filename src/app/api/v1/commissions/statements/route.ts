import { NextResponse } from "next/server";
import type { CommissionSettlementStatus, CommissionType } from "@prisma/client";
import { queryCommissionStatementsForActor } from "@/server/finance/commission.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const url = new URL(request.url);
  const commissionTypeParam = url.searchParams.get("commissionType");
  const statusParam = url.searchParams.get("status");
  const marketId = url.searchParams.get("marketId") ?? undefined;
  const playerId = url.searchParams.get("playerId") ?? undefined;
  const gameCategory = url.searchParams.get("gameCategory") ?? undefined;
  const from = url.searchParams.get("from") ?? undefined;
  const to = url.searchParams.get("to") ?? undefined;
  const page = Number(url.searchParams.get("page") ?? 1);
  const limit = Number(url.searchParams.get("limit") ?? 25);

  const commissionType =
    commissionTypeParam === "MATCH" ||
    commissionTypeParam === "SESSION" ||
    commissionTypeParam === "CASINO"
      ? (commissionTypeParam as CommissionType)
      : undefined;

  const status =
    statusParam === "POSTED" || statusParam === "ZERO_NOOP" || statusParam === "REVERSED"
      ? (statusParam as CommissionSettlementStatus)
      : undefined;

  try {
    const result = await queryCommissionStatementsForActor(actor, {
      commissionType,
      status,
      marketId,
      playerId,
      gameCategory,
      from,
      to,
      page,
      limit,
    });
    return NextResponse.json(result);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
