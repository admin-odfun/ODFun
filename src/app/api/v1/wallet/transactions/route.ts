import { NextResponse } from "next/server";
import { z } from "zod";
import { LedgerCategory, LedgerDirection } from "@prisma/client";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { getWalletTransactionsForActor } from "@/server/finance/wallet.service";

const querySchema = z.object({
  userId: z.string().uuid().optional(),
  direction: z.nativeEnum(LedgerDirection).optional(),
  category: z.nativeEnum(LedgerCategory).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const url = new URL(request.url);
  const rawQuery = {
    userId: url.searchParams.get("userId") || undefined,
    direction: url.searchParams.get("direction") || undefined,
    category: url.searchParams.get("category") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    page: url.searchParams.get("page") || undefined,
    limit: url.searchParams.get("limit") || undefined,
  };

  const parsed = querySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid wallet transactions filter.",
      "वॉलेट ट्रांजैक्शन फ़िल्टर अमान्य है।",
      meta.requestId
    );
  }

  try {
    const data = await getWalletTransactionsForActor(actor, parsed.data);
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
