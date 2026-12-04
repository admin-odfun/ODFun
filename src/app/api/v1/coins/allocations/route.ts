import { NextResponse } from "next/server";
import { z } from "zod";
import { CoinDirection } from "@prisma/client";
import { requireAuthGuard, jsonError } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import { listCoinAllocationsForActor } from "@/server/finance/coin-allocation.service";
import { listDirectChildrenCoinAccounts } from "@/server/finance/wallet.service";

const querySchema = z.object({
  userId: z.string().uuid().optional(),
  direction: z.nativeEnum(CoinDirection).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  includeDirectChildren: z.enum(["true", "false"]).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    userId: url.searchParams.get("userId") || undefined,
    direction: url.searchParams.get("direction") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    page: url.searchParams.get("page") || undefined,
    limit: url.searchParams.get("limit") || undefined,
    includeDirectChildren: url.searchParams.get("includeDirectChildren") || undefined,
  });

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid coin allocations filter.",
      "कॉइन एलोकेशन फ़िल्टर अमान्य है।",
      meta.requestId
    );
  }

  try {
    const data = await listCoinAllocationsForActor(actor, parsed.data);
    const directChildren =
      parsed.data.includeDirectChildren === "true"
        ? await listDirectChildrenCoinAccounts(actor)
        : undefined;

    return NextResponse.json({
      ...data,
      ...(directChildren !== undefined ? { directChildren } : {}),
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
