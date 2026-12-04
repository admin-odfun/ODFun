import { NextResponse } from "next/server";
import { CashPaymentMethod, CashTransactionStatus } from "@prisma/client";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  createCashTransaction,
  listCashTransactionsForActor,
} from "@/server/finance/cash-transaction.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const listQuerySchema = z.object({
  userId: z.string().uuid().optional(),
  perspective: z.enum(["CASH_RECEIVED", "CASH_PAID"]).optional(),
  paymentMethod: z.nativeEnum(CashPaymentMethod).optional(),
  status: z.nativeEnum(CashTransactionStatus).optional(),
  search: z.string().max(100).optional(),
  from: z.string().max(64).optional(),
  to: z.string().max(64).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

const createCashBodySchema = z.object({
  perspectiveType: z.enum(["CASH_RECEIVED", "CASH_PAID"]),
  counterpartyUserId: z.string().uuid(),
  amount: z.union([z.string().min(1), z.number().positive()]),
  paymentMethod: z.nativeEnum(CashPaymentMethod).default("CASH"),
  externalRef: z.string().max(120).optional().nullable(),
  transactionDate: z.string().max(64).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);

  const parsed = listQuerySchema.safeParse({
    userId: searchParams.get("userId") || undefined,
    perspective: searchParams.get("perspective") || undefined,
    paymentMethod: searchParams.get("paymentMethod") || undefined,
    status: searchParams.get("status") || undefined,
    search: searchParams.get("search") || undefined,
    from: searchParams.get("from") || undefined,
    to: searchParams.get("to") || undefined,
    page: searchParams.get("page") || 1,
    limit: searchParams.get("limit") || 20,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid cash transaction filter parameters.",
      "कैश ट्रांजैक्शन फ़िल्टर मान्य नहीं हैं।",
      meta.requestId
    );
  }

  try {
    const data = await listCashTransactionsForActor(actor, parsed.data);
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}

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

  const rate = await consumeRateLimit(`cash:create:${actor.userId}`, 30, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many cash transaction requests. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक कैश ट्रांजैक्शन अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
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

  const parsed = createCashBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid cash transaction payload.",
      "कैश ट्रांजैक्शन डेटा मान्य नहीं है।",
      meta.requestId
    );
  }

  try {
    const result = await createCashTransaction(actor, meta, {
      ...parsed.data,
      idempotencyKey,
      endpoint: "POST:/api/v1/cash/transactions",
    });
    return NextResponse.json(
      { ...result.body, idempotentReplay: result.replayed },
      { status: result.statusCode }
    );
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
