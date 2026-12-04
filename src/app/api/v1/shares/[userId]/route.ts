import { NextResponse } from "next/server";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { toFinanceHttpError } from "@/server/finance/errors";
import {
  getUserPlShareDetailsForActor,
  updateDirectChildPlShare,
} from "@/server/finance/pl-share.service";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const patchShareSchema = z.object({
  plSharePct: z.union([z.string().min(1), z.number().min(0).max(100)]),
  reason: z.string().max(300).optional().nullable(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { userId } = await context.params;

  try {
    const details = await getUserPlShareDetailsForActor(actor, userId);
    return NextResponse.json(details);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "MASTER",
    "SUPER_AGENT",
  ]);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const { userId } = await context.params;

  const rate = await consumeRateLimit(`shares:update:${actor.userId}`, 30, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many P&L share updates. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक P&L शेयर बदलाव अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
      meta.requestId
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", meta.requestId);
  }

  const parsed = patchShareSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid P&L share percentage payload.",
      "P&L प्रतिशत डेटा मान्य नहीं है।",
      meta.requestId
    );
  }

  try {
    const updated = await updateDirectChildPlShare(actor, userId, parsed.data, meta);
    return NextResponse.json(updated);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
