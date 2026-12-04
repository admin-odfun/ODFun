import { NextResponse } from "next/server";
import { BetSide, BetStatus, MarketType } from "@prisma/client";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  listBetsForActor,
  placePlayerBetWithSnapshot,
} from "@/server/finance/bet-pl-settlement.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const placeBetSchema = z.object({
  marketId: z.string().uuid(),
  selection: z.string().trim().min(1).max(160),
  side: z.nativeEnum(BetSide),
  oddsOrRun: z.union([z.string().min(1), z.number().positive()]),
  stake: z.union([z.string().min(1), z.number().positive()]),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);
  const marketTypeParam = searchParams.get("marketType");
  const statusParam = searchParams.get("status");
  const marketType =
    marketTypeParam === "MATCH" || marketTypeParam === "SESSION" || marketTypeParam === "CASINO"
      ? (marketTypeParam as MarketType)
      : undefined;
  const status =
    statusParam === "OPEN" ||
    statusParam === "WON" ||
    statusParam === "LOST" ||
    statusParam === "VOID" ||
    statusParam === "CANCELLED"
      ? (statusParam as BetStatus)
      : undefined;

  try {
    const data = await listBetsForActor(actor, {
      playerId: searchParams.get("playerId") || undefined,
      marketType,
      status,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      page: Number(searchParams.get("page") || 1),
      limit: Number(searchParams.get("limit") || 50),
    });
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}

export async function POST(request: Request) {
  const auth = await requireAuthGuard(request, ["PLAYER"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  const rate = await consumeRateLimit(`bets:place:${actor.userId}`, 60, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many bet placement requests. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक बेट लगाने के अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
      meta.requestId
    );
  }

  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!idempotencyKey || idempotencyKey.length > 128) {
    return jsonError(
      400,
      "MISSING_IDEMPOTENCY_KEY",
      "Idempotency-Key header is required (1-128 characters).",
      "Idempotency-Key हेडर आवश्यक है (1-128 अक्षर)।",
      meta.requestId
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(
      400,
      "INVALID_JSON",
      "Malformed JSON request body.",
      "अमान्य JSON अनुरोध।",
      meta.requestId
    );
  }

  const parsed = placeBetSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid bet placement payload.",
      "बेट प्लेसमेंट डेटा अमान्य है।",
      meta.requestId
    );
  }

  try {
    const result = await placePlayerBetWithSnapshot(actor, meta, {
      marketId: parsed.data.marketId,
      selection: parsed.data.selection,
      side: parsed.data.side,
      oddsOrRun: parsed.data.oddsOrRun,
      stake: parsed.data.stake,
      idempotencyKey,
      endpoint: "POST:/api/v1/bets",
    });

    return NextResponse.json(result.body, { status: result.statusCode });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
