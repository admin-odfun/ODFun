import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/server/audit/audit.service";
import { exchangeGoogleCodeAndVerifyIdToken, type OAuthStatePayload } from "@/server/auth/google";
import { createMfaChallenge, hasVerifiedMfa } from "@/server/auth/mfa";
import {
  createAuthSession,
  extractRequestMeta,
  MFA_CHALLENGE_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
  setSessionCookie,
} from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

export async function GET(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const cookieStore = await cookies();
  const rawStateCookie = cookieStore.get(OAUTH_STATE_COOKIE_NAME)?.value;

  const failRedirect = (reason: string) => {
    const target = new URL(`/login?error=${encodeURIComponent(reason)}`, url.origin);
    const res = NextResponse.redirect(target);
    res.cookies.delete(OAUTH_STATE_COOKIE_NAME);
    return res;
  };

  if (!code || !state || !rawStateCookie) {
    return failRedirect("google_state_invalid");
  }

  let savedState: OAuthStatePayload;
  try {
    savedState = JSON.parse(rawStateCookie) as OAuthStatePayload;
  } catch {
    return failRedirect("google_state_invalid");
  }

  if (savedState.state !== state) {
    return failRedirect("google_state_mismatch");
  }

  try {
    const profile = await exchangeGoogleCodeAndVerifyIdToken(code, savedState.codeVerifier);
    if (!profile.emailVerified) {
      return failRedirect("google_email_unverified");
    }

    // Strict account binding: look up linked OAuthAccount OR existing user by verified email
    const existingOauth = await prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider: "GOOGLE",
          providerAccountId: profile.sub,
        },
      },
      include: { user: true },
    });

    const user =
      existingOauth?.user ??
      (await prisma.user.findUnique({
        where: { email: profile.email },
      }));

    if (!user) {
      await prisma.loginHistory.create({
        data: {
          identifierAttempted: profile.email,
          authMethod: "GOOGLE",
          success: false,
          failureReason: "ACCOUNT_NOT_PROVISIONED",
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
      });
      return failRedirect("account_not_provisioned");
    }

    if (user.status === "SUSPENDED" || user.status === "LOCKED") {
      return failRedirect("account_disabled");
    }

    if (!existingOauth) {
      await prisma.oAuthAccount.create({
        data: {
          userId: user.id,
          provider: "GOOGLE",
          providerAccountId: profile.sub,
        },
      });
    }

    const mfaEnabled = await hasVerifiedMfa(user.id);
    if (mfaEnabled) {
      const challenge = await createMfaChallenge(user.id);
      const res = NextResponse.redirect(new URL("/login/mfa", url.origin));
      res.cookies.delete(OAUTH_STATE_COOKIE_NAME);
      res.cookies.set(MFA_CHALLENGE_COOKIE_NAME, challenge.rawChallengeToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        expires: challenge.expiresAt,
      });
      return res;
    }

    const session = await createAuthSession(user, meta);
    await prisma.$transaction(async (tx) => {
      await tx.loginHistory.create({
        data: {
          userId: user.id,
          identifierAttempted: profile.email,
          authMethod: "GOOGLE",
          success: true,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
      });
      await recordAuditLog(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: "AUTH_GOOGLE_LOGIN_SUCCESS",
        targetType: "SESSION",
        targetId: session.sessionId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });
    });

    const res = NextResponse.redirect(new URL(ROLE_DASHBOARD_PATH[user.role], url.origin));
    res.cookies.delete(OAUTH_STATE_COOKIE_NAME);
    setSessionCookie(res, session.rawToken, session.expiresAt);
    return res;
  } catch {
    return failRedirect("google_auth_failed");
  }
}
