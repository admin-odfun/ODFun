import { NextResponse } from "next/server";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { reverseFinancialTransaction } from "@/server/finance/ledger.service";

const reversalBodySchema = z.object({
  transactionId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export async function POST(request: Request) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  const rate = await consumeRateLimit(`ledger:reversal:${actor.userId}`, 15, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many reversal requests. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक रिवर्सल अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद पुनः प्रयास करें।`,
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

  const parsed = reversalBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid reversal payload.",
      "रिवर्सल डेटा मान्य नहीं है।",
      meta.requestId
    );
  }

  try {
    const result = await reverseFinancialTransaction(actor, meta, {
      transactionId: parsed.data.transactionId,
      reason: parsed.data.reason,
      idempotencyKey,
      endpoint: "POST:/api/v1/ledger/reversals",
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
