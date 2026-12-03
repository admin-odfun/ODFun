import { NextResponse } from "next/server";
import { UserStatus } from "@prisma/client";
import { z } from "zod";
import { jsonError, requireAuthGuard, requireManageTargetGuard } from "@/server/rbac/guards";
import { HierarchyForbiddenError, HierarchyNotFoundError, updateDescendantStatus } from "@/server/rbac/hierarchy";

const statusSchema = z.object({
  status: z.nativeEnum(UserStatus),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ userId: string }> }
): Promise<NextResponse> {
  const guard = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "SUB_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!guard.ok) return guard.response;

  const { userId } = await context.params;
  const denied = await requireManageTargetGuard(guard.ctx.actor, userId, guard.ctx.meta.requestId);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", guard.ctx.meta.requestId);
  }

  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, "VALIDATION_ERROR", "Invalid status value.", "गलत स्टेटस।", guard.ctx.meta.requestId);
  }

  try {
    const updated = await updateDescendantStatus(guard.ctx.actor, userId, parsed.data.status, guard.ctx.meta);
    return NextResponse.json({ user: updated });
  } catch (err) {
    if (err instanceof HierarchyForbiddenError) {
      return jsonError(403, "FORBIDDEN", err.message, "अनुमति नहीं है।", guard.ctx.meta.requestId);
    }
    if (err instanceof HierarchyNotFoundError) {
      return jsonError(404, "USER_NOT_FOUND", err.message, "यूज़र नहीं मिला।", guard.ctx.meta.requestId);
    }
    throw err;
  }
}
