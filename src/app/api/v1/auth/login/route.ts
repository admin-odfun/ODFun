import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { createMfaChallenge, hasVerifiedMfa } from "@/server/auth/mfa";
import { verifyPasswordArgon2id } from "@/server/auth/password";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import {
  createAuthSession,
  extractRequestMeta,
  MFA_CHALLENGE_COOKIE_NAME,
  setSessionCookie,
} from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";
import { jsonError } from "@/server/rbac/guards";

const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(255),
  password: z.string().min(1).max(128),
});

export async function POST(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON request body.", "गलत JSON अनुरोध।", meta.requestId);
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid login input.",
      "कृपया सही Username/Email और Password दर्ज करें।",
      meta.requestId
    );
  }

  const identifier = parsed.data.identifier.toLowerCase();
  const ipKey = meta.ipAddress ?? "unknown";

  const [ipLimit, idLimit] = await Promise.all([
    consumeRateLimit(`login:ip:${ipKey}`, 40, 60),
    consumeRateLimit(`login:id:${identifier}`, 25, 300),
  ]);

  if (!ipLimit.allowed || !idLimit.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      "Too many login attempts. Please wait and try again.",
      "बहुत अधिक लॉग-इन प्रयास। कृपया कुछ देर बाद प्रयास करें।",
      meta.requestId
    );
  }

  const user = await prisma.user.findFirst({
    where: {
      OR: [{ username: identifier }, { email: identifier }],
    },
    include: {
      credential: true,
    },
  });

  if (!user || !user.credential) {
    await prisma.loginHistory.create({
      data: {
        userId: user?.id ?? null,
        identifierAttempted: identifier,
        authMethod: "PASSWORD",
        success: false,
        failureReason: "INVALID_CREDENTIALS",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });
    return jsonError(
      401,
      "INVALID_CREDENTIALS",
      "Invalid username/email or password.",
      "Username/Email या Password गलत है।",
      meta.requestId
    );
  }

  if (user.isArchived || user.status === "SUSPENDED" || user.status === "LOCKED") {
    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        identifierAttempted: identifier,
        authMethod: "PASSWORD",
        success: false,
        failureReason: user.isArchived ? "ACCOUNT_ARCHIVED" : `ACCOUNT_${user.status}`,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });
    return jsonError(
      403,
      user.isArchived ? "ACCOUNT_ARCHIVED" : "ACCOUNT_DISABLED",
      user.isArchived
        ? "This legacy account has been archived and cannot sign in."
        : "Your account is locked or suspended. Contact your upline.",
      user.isArchived
        ? "यह लेगेसी अकाउंट आर्काइव हो चुका है और लॉग-इन के लिए उपलब्ध नहीं है।"
        : "आपका अकाउंट लॉक या निलंबित है। अपने अपलाइन से संपर्क करें।",
      meta.requestId
    );
  }

  if (user.credential.lockedUntil && user.credential.lockedUntil > new Date()) {
    return jsonError(
      423,
      "ACCOUNT_TEMP_LOCKED",
      "Account temporarily locked due to failed attempts. Try again later.",
      "असफल प्रयासों के कारण अकाउंट अस्थायी रूप से लॉक है।",
      meta.requestId
    );
  }

  const validPassword = verifyPasswordArgon2id(parsed.data.password, user.credential.passwordHash);
  if (!validPassword) {
    const nextAttempts = user.credential.failedLoginAttempts + 1;
    const lockUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;

    await prisma.$transaction([
      prisma.userCredential.update({
        where: { userId: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil: lockUntil,
        },
      }),
      prisma.loginHistory.create({
        data: {
          userId: user.id,
          identifierAttempted: identifier,
          authMethod: "PASSWORD",
          success: false,
          failureReason: "WRONG_PASSWORD",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
      }),
    ]);

    return jsonError(
      401,
      "INVALID_CREDENTIALS",
      "Invalid username/email or password.",
      "Username/Email या Password गलत है।",
      meta.requestId
    );
  }

  // Reset failed attempt counter
  if (user.credential.failedLoginAttempts > 0 || user.credential.lockedUntil) {
    await prisma.userCredential.update({
      where: { userId: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
  }

  const mfaEnabled = await hasVerifiedMfa(user.id);
  if (mfaEnabled) {
    const challenge = await createMfaChallenge(user.id);
    const response = NextResponse.json(
      {
        mfaRequired: true,
        redirectTo: "/login/mfa",
      },
      { status: 200 }
    );
    response.cookies.set(MFA_CHALLENGE_COOKIE_NAME, challenge.rawChallengeToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: challenge.expiresAt,
    });
    return response;
  }

  const session = await createAuthSession(user, meta);
  await prisma.$transaction(async (tx) => {
    await tx.loginHistory.create({
      data: {
        userId: user.id,
        identifierAttempted: identifier,
        authMethod: "PASSWORD",
        success: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });
    await recordAuditLog(tx, {
      actorUserId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_SUCCESS",
      targetType: "SESSION",
      targetId: session.sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });

  const mustChangePassword = user.credential.mustChangePassword;
  const response = NextResponse.json(
    {
      mfaRequired: false,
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
    },
    { status: 200 }
  );
  setSessionCookie(response, session.rawToken, session.expiresAt);
  return response;
}
