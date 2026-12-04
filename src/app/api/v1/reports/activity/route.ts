import { NextResponse } from "next/server";
import { LedgerBucket, LedgerCategory } from "@prisma/client";
import { toFinanceHttpError } from "@/server/finance/errors";
import { queryCompleteFinancialActivityForActor } from "@/server/finance/reports.service";
import { requireAuthGuard } from "@/server/rbac/guards";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { searchParams } = new URL(request.url);
  const bucketParam = searchParams.get("bucket");
  const categoryParam = searchParams.get("category");

  const bucket =
    bucketParam && Object.values(LedgerBucket).includes(bucketParam as LedgerBucket)
      ? (bucketParam as LedgerBucket)
      : undefined;
  const category =
    categoryParam && Object.values(LedgerCategory).includes(categoryParam as LedgerCategory)
      ? (categoryParam as LedgerCategory)
      : undefined;

  try {
    const data = await queryCompleteFinancialActivityForActor(actor, {
      userId: searchParams.get("userId") || undefined,
      bucket,
      category,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      page: Number(searchParams.get("page") || 1),
      limit: Number(searchParams.get("limit") || 25),
    });
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
