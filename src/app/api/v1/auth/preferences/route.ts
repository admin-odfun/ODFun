import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";

const prefSchema = z.object({
  preferredLocale: z.enum(["hi-en", "en"]),
});

export async function PATCH(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request);
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", guard.ctx.meta.requestId);
  }

  const parsed = prefSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Invalid locale preference.",
      "गलत भाषा विकल्प।",
      guard.ctx.meta.requestId
    );
  }

  const updated = await prisma.user.update({
    where: { id: guard.ctx.actor.userId },
    data: { preferredLocale: parsed.data.preferredLocale },
    select: { preferredLocale: true },
  });

  return NextResponse.json(updated);
}
