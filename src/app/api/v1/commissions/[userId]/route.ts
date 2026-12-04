import { NextResponse } from "next/server";
import { z } from "zod";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  getUserCommissionPolicyDetailsForActor,
  updateDirectChildCasinoCategoryPolicy,
  updateDirectChildCommissionPolicy,
} from "@/server/finance/commission-policy.service";
import { toFinanceHttpError } from "@/server/finance/errors";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const patchCommissionSchema = z
  .object({
    matchCommPct: z.union([z.string().min(1), z.number().min(0).max(100)]).optional(),
    sessionCommPct: z.union([z.string().min(1), z.number().min(0).max(100)]).optional(),
    casinoCommPct: z.union([z.string().min(1), z.number().min(0).max(100)]).optional(),
    gameCategory: z.string().min(1).max(64).optional(),
    providerCode: z.string().min(1).max(64).optional(),
    reason: z.string().max(300).optional().nullable(),
  })
  .refine(
    (data) =>
      data.matchCommPct !== undefined ||
      data.sessionCommPct !== undefined ||
      data.casinoCommPct !== undefined,
    { message: "मैच, सेशन या कैसीनो कमीशन में से कम से कम एक प्रतिशत आवश्यक है।" }
  );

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
    const details = await getUserCommissionPolicyDetailsForActor(actor, userId);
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

  const rate = await consumeRateLimit(`commissions:update:${actor.userId}`, 30, 60);
  if (!rate.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      `Too many commission policy updates. Retry after ${rate.retryAfterSeconds}s.`,
      `बहुत अधिक कमीशन नीति बदलाव अनुरोध। ${rate.retryAfterSeconds} सेकंड बाद प्रयास करें।`,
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
      "Invalid JSON payload.",
      "अमान्य JSON डेटा।",
      meta.requestId
    );
  }

  const parsed = patchCommissionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid commission payload.",
      "कमीशन डेटा अमान्य है।",
      meta.requestId
    );
  }

  try {
    if (parsed.data.gameCategory && parsed.data.casinoCommPct !== undefined) {
      const updated = await updateDirectChildCasinoCategoryPolicy(
        actor,
        userId,
        {
          gameCategory: parsed.data.gameCategory,
          providerCode: parsed.data.providerCode,
          casinoCommPct: parsed.data.casinoCommPct,
          reason: parsed.data.reason,
        },
        meta
      );
      return NextResponse.json(updated);
    }
    const updated = await updateDirectChildCommissionPolicy(actor, userId, parsed.data, meta);
    return NextResponse.json(updated);
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
