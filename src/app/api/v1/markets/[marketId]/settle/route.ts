import { NextResponse } from "next/server";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { settleMarketAndPostPl } from "@/server/finance/bet-pl-settlement.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const betOverrideSchema = z.object({
  outcome: z.enum(["WON", "LOST", "VOID", "CANCELLED"]),
  playerNetPl: z.union([z.string(), z.number()]).optional(),
});

const settleMarketSchema = z.object({
  settlementKey: z.string().trim().min(1).max(128),
  declaredResult: z.string().trim().min(1).max(160),
  winningSelection: z.string().trim().max(160).optional(),
  isVoidMarket: z.boolean().optional().default(false),
  betOverrides: z.record(z.string().uuid(), betOverrideSchema).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ marketId: string }> }
) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { marketId } = await context.params;

  const rate = await consumeRateLimit(`markets:settle:${actor.userId}`, 20, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many settlement requests. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक सेटलमेंट अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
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

  const parsed = settleMarketSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid market settlement payload.",
      "मार्केट सेटलमेंट डेटा अमान्य है।",
      meta.requestId
    );
  }

  try {
    const result = await settleMarketAndPostPl(actor, meta, {
      marketId,
      settlementKey: parsed.data.settlementKey,
      declaredResult: parsed.data.declaredResult,
      winningSelection: parsed.data.winningSelection,
      isVoidMarket: parsed.data.isVoidMarket,
      betOverrides: parsed.data.betOverrides,
      idempotencyKey,
      endpoint: `POST:/api/v1/markets/${marketId}/settle`,
    });

    return NextResponse.json(result.body, { status: result.statusCode });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
