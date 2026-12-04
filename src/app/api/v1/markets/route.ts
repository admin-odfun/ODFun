import { NextResponse } from "next/server";
import { MarketType } from "@prisma/client";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  createMarketForAdmin,
  listMarketsForActor,
} from "@/server/finance/bet-pl-settlement.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const createMarketSchema = z.object({
  sportOrCategory: z.string().trim().min(1).max(64),
  eventName: z.string().trim().min(1).max(200),
  marketType: z.nativeEnum(MarketType).default("MATCH"),
});

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { meta } = auth.ctx;
  try {
    const data = await listMarketsForActor();
    return NextResponse.json(data);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}

export async function POST(request: Request) {
  const auth = await requireAuthGuard(request, ["MASTER_ADMIN"]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;

  const rate = await consumeRateLimit(`markets:create:${actor.userId}`, 30, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many market creation requests. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक मार्केट निर्माण अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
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

  const parsed = createMarketSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid market creation payload.",
      "मार्केट डेटा अमान्य है।",
      meta.requestId
    );
  }

  try {
    const result = await createMarketForAdmin(actor, meta, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
