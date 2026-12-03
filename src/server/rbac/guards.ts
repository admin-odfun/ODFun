import { NextResponse } from "next/server";
import type { UserRole } from "@prisma/client";
import {
  extractRequestMeta,
  getAuthenticatedActor,
  type AuthenticatedActor,
  type RequestMeta,
} from "@/server/auth/session";
import { canManageTargetUser, canViewTargetUser } from "@/server/rbac/hierarchy";

export interface GuardResult {
  actor: AuthenticatedActor;
  meta: RequestMeta;
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  messageHiEn: string,
  requestId: string
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        messageHiEn,
        requestId,
      },
    },
    { status }
  );
}

export async function requireAuthGuard(
  request: Request,
  allowedRoles?: UserRole[]
): Promise<{ ok: true; ctx: GuardResult } | { ok: false; response: NextResponse }> {
  const meta = extractRequestMeta(request.headers);
  const actor = await getAuthenticatedActor();

  if (!actor) {
    return {
      ok: false,
      response: jsonError(
        401,
        "UNAUTHORIZED",
        "Authentication required.",
        "कृपया पहले लॉग-इन करें।",
        meta.requestId
      ),
    };
  }

  if (allowedRoles && !allowedRoles.includes(actor.role)) {
    return {
      ok: false,
      response: jsonError(
        403,
        "FORBIDDEN",
        "Your role is not permitted to perform this action.",
        "आपके रोल को इस कार्य की अनुमति नहीं है।",
        meta.requestId
      ),
    };
  }

  return { ok: true, ctx: { actor, meta } };
}

export async function requireViewTargetGuard(
  actor: AuthenticatedActor,
  targetUserId: string,
  requestId: string
): Promise<NextResponse | null> {
  const allowed = await canViewTargetUser(actor, targetUserId);
  if (!allowed) {
    return jsonError(
      403,
      "BRANCH_FORBIDDEN",
      "Cross-branch or unauthorized user access is denied.",
      "अन्य branch या अनधिकृत यूज़र डेटा देखना मना है।",
      requestId
    );
  }
  return null;
}

export async function requireManageTargetGuard(
  actor: AuthenticatedActor,
  targetUserId: string,
  requestId: string
): Promise<NextResponse | null> {
  const allowed = await canManageTargetUser(actor, targetUserId);
  if (!allowed) {
    return jsonError(
      403,
      "BRANCH_FORBIDDEN",
      "You can only manage authorized descendants in your own branch.",
      "आप केवल अपने branch के authorized यूज़र्स को ही मैनेज कर सकते हैं।",
      requestId
    );
  }
  return null;
}
