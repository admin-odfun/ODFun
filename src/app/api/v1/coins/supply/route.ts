import { NextResponse } from "next/server";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import {
  executeCoinSupply,
  listCoinSupplyHistory,
} from "@/server/finance/coin-supply.service";

const supplyBodySchema = z.object({
  amount: z.union([z.string().min(1), z.number().positive()]),
  reason: z.string().max(500).optional().nullable(),
});

const listQuerySchema = z.object({
  search: z.string().max(120).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const url = new URL(request.url);
  const parsed = listQuerySchema.safeParse({
    search: url.searchParams.get("search") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    page: url.searchParams.get("page") || undefined,
    limit: url.searchParams.get("limit") || undefined,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid Coin Supply filter parameters.",
      "कॉइन सप्लाई फ़िल्टर अमान्य हैं।",
      meta.requestId
    );
  }

  try {
    const data = await listCoinSupplyHistory(actor, parsed.data);
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}

export async function POST(request: Request) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  const rate = await consumeRateLimit(`coins:supply:${actor.userId}`, 20, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many Coin Supply requests. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक कॉइन सप्लाई अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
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

  const parsed = supplyBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid Coin Supply payload.",
      "कॉइन सप्लाई डेटा मान्य नहीं है।",
      meta.requestId
    );
  }

  try {
    const result = await executeCoinSupply(actor, meta, {
      amount: parsed.data.amount,
      reason: parsed.data.reason,
      idempotencyKey,
      endpoint: "POST:/api/v1/coins/supply",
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
