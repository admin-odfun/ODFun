import { NextResponse } from "next/server";
import { CashPaymentMethod, CashTransactionStatus } from "@prisma/client";
import { z } from "zod";
import { getCashReportsForActor } from "@/server/finance/cash-transaction.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const reportsQuerySchema = z.object({
  userId: z.string().uuid().optional(),
  perspective: z.enum(["CASH_RECEIVED", "CASH_PAID"]).optional(),
  paymentMethod: z.nativeEnum(CashPaymentMethod).optional(),
  status: z.nativeEnum(CashTransactionStatus).optional(),
  search: z.string().max(100).optional(),
  from: z.string().max(64).optional(),
  to: z.string().max(64).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);

  const parsed = reportsQuerySchema.safeParse({
    userId: searchParams.get("userId") || undefined,
    perspective: searchParams.get("perspective") || undefined,
    paymentMethod: searchParams.get("paymentMethod") || undefined,
    status: searchParams.get("status") || undefined,
    search: searchParams.get("search") || undefined,
    from: searchParams.get("from") || undefined,
    to: searchParams.get("to") || undefined,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid cash reports query parameters.",
      "कैश रिपोर्ट फ़िल्टर मान्य नहीं हैं।",
      meta.requestId
    );
  }

  try {
    const reports = await getCashReportsForActor(actor, parsed.data);
    return NextResponse.json({ reports });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
