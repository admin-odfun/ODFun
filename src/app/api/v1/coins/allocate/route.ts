import { NextResponse } from "next/server";
import { z } from "zod";
import { CoinDirection } from "@prisma/client";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { executeCoinOperation } from "@/server/finance/coin-allocation.service";

const allocateBodySchema = z.object({
  targetUserId: z.string().uuid(),
  amount: z.union([z.string().min(1), z.number().positive()]),
  direction: z.nativeEnum(CoinDirection).optional().default("ALLOCATE"),
  remarks: z.string().max(500).optional().nullable(),
});

export async function POST(request: Request) {
  const auth = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "SUB_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  const rate = await consumeRateLimit(`coins:allocate:${actor.userId}`, 30, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many coin operations. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक कॉइन अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद पुनः प्रयास करें।`,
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

  const parsed = allocateBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid coin allocation payload.",
      "कॉइन एलोकेशन डेटा मान्य नहीं है।",
      meta.requestId
    );
  }

  try {
    const result = await executeCoinOperation(actor, meta, {
      targetUserId: parsed.data.targetUserId,
      amount: parsed.data.amount,
      direction: parsed.data.direction,
      remarks: parsed.data.remarks,
      idempotencyKey,
      endpoint: "POST:/api/v1/coins/allocate",
    });

    return NextResponse.json(result.body, {
      status: result.statusCode,
      headers: {
        "X-Idempotency-Replayed": result.replayed ? "true" : "false",
      },
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
