import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { verifyMfaChallengeCode } from "@/server/auth/mfa";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  createAuthSession,
  extractRequestMeta,
  MFA_CHALLENGE_COOKIE_NAME,
  setSessionCookie,
} from "@/server/auth/session";
import { jsonError } from "@/server/rbac/guards";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

const verifySchema = z.object({
  code: z.string().trim().min(6).max(16),
});

export async function POST(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);
  const ipKey = meta.ipAddress ?? "unknown";
  const rl = await consumeRateLimit(`mfa:ip:${ipKey}`, 15, 300);
  if (!rl.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      "Too many MFA attempts. Wait before retrying.",
      "बहुत अधिक MFA प्रयास। कृपया थोड़ी देर बाद प्रयास करें।",
      meta.requestId
    );
  }

  const cookieStore = await cookies();
  const challengeToken = cookieStore.get(MFA_CHALLENGE_COOKIE_NAME)?.value;
  if (!challengeToken) {
    return jsonError(
      401,
      "MFA_CHALLENGE_MISSING",
      "No active MFA challenge. Please sign in again.",
      "MFA सत्र समाप्त हो गया है। कृपया फिर से लॉग-इन करें।",
      meta.requestId
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", meta.requestId);
  }

  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Enter a valid 6-digit TOTP or backup code.",
      "कृपया सही 6-अंकीय कोड या backup code दर्ज करें।",
      meta.requestId
    );
  }

  const result = await verifyMfaChallengeCode(challengeToken, parsed.data.code);
  if (!result.valid || !result.userId) {
    return jsonError(
      401,
      "MFA_INVALID",
      result.reason ?? "Invalid MFA verification code.",
      "कोड गलत है या समय समाप्त हो गया है।",
      meta.requestId
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: result.userId },
    select: {
      id: true,
      username: true,
      fullName: true,
      role: true,
      preferredLocale: true,
      credential: { select: { mustChangePassword: true } },
    },
  });

  if (!user) {
    return jsonError(401, "USER_NOT_FOUND", "User not found.", "यूज़र नहीं मिला।", meta.requestId);
  }

  const session = await createAuthSession(user, meta);
  await prisma.$transaction(async (tx) => {
    await tx.loginHistory.create({
      data: {
        userId: user.id,
        identifierAttempted: user.username,
        authMethod: "MFA",
        success: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });
    await recordAuditLog(tx, {
      actorUserId: user.id,
      actorRole: user.role,
      action: result.usedBackupCode ? "AUTH_MFA_BACKUP_SUCCESS" : "AUTH_MFA_SUCCESS",
      targetType: "SESSION",
      targetId: session.sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });

  const mustChangePassword = user.credential?.mustChangePassword ?? false;
  const response = NextResponse.json({
    verified: true,
    mustChangePassword,
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      preferredLocale: user.preferredLocale,
    },
    redirectTo: mustChangePassword
      ? "/settings/security?forcePasswordChange=1"
      : ROLE_DASHBOARD_PATH[user.role],
  });
  setSessionCookie(response, session.rawToken, session.expiresAt);
  response.cookies.set(MFA_CHALLENGE_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
