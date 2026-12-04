import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import type { User, UserRole, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRedisClient } from "@/lib/redis";
import { generateOpaqueToken, sha256Hex } from "@/server/auth/crypto-utils";

export const SESSION_COOKIE_NAME = "odfun_session";
export const MFA_CHALLENGE_COOKIE_NAME = "odfun_mfa_challenge";
export const OAUTH_STATE_COOKIE_NAME = "odfun_oauth_state";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string;
}

export interface AuthenticatedActor {
  sessionId: string;
  userId: string;
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  preferredLocale: string;
  parentId: string | null;
  mustChangePassword?: boolean;
}

export function extractRequestMeta(headers: Headers): RequestMeta {
  const forwardedFor = headers.get("x-forwarded-for");
  const realIp = headers.get("x-real-ip");
  const ipAddress = forwardedFor ? forwardedFor.split(",")[0].trim() : realIp;
  const userAgent = headers.get("user-agent");
  const requestId = headers.get("x-request-id") ?? generateOpaqueToken(12);
  return {
    ipAddress: ipAddress ?? null,
    userAgent: userAgent ?? null,
    requestId,
  };
}

export function parseDeviceName(userAgent: string | null): string {
  if (!userAgent) return "Unknown Device";
  const ua = userAgent.toLowerCase();
  const os = ua.includes("android")
    ? "Android"
    : ua.includes("iphone") || ua.includes("ipad")
      ? "iOS"
      : ua.includes("windows")
        ? "Windows"
        : ua.includes("mac")
          ? "macOS"
          : ua.includes("linux")
            ? "Linux"
            : "Other OS";
  const browser = ua.includes("edg/")
    ? "Edge"
    : ua.includes("chrome/")
      ? "Chrome"
      : ua.includes("firefox/")
        ? "Firefox"
        : ua.includes("safari/")
          ? "Safari"
          : "Browser";
  return `${browser} on ${os}`;
}

export function setSessionCookie(response: NextResponse, rawToken: string, expiresAt: Date): void {
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function createAuthSession(
  user: Pick<User, "id">,
  meta: RequestMeta
): Promise<{ rawToken: string; sessionId: string; expiresAt: Date }> {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const session = await prisma.authSession.create({
    data: {
      userId: user.id,
      tokenHash,
      deviceName: parseDeviceName(meta.userAgent),
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
      expiresAt,
    },
  });

  return { rawToken, sessionId: session.id, expiresAt };
}

export async function getAuthenticatedActorFromToken(
  rawToken: string | undefined
): Promise<AuthenticatedActor | null> {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);

  const session = await prisma.authSession.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
          isArchived: true,
          preferredLocale: true,
          parentId: true,
          credential: {
            select: {
              mustChangePassword: true,
            },
          },
        },
      },
    },
  });

  if (!session || session.revokedAt !== null || session.expiresAt <= new Date()) {
    return null;
  }

  try {
    const redis = getRedisClient();
    if (redis.status === "wait") await redis.connect();
    const isRevoked = await redis.get(`odfun:revoked_session:${session.id}`);
    if (isRevoked) return null;
  } catch {
    // DB revokedAt remains authoritative if Redis is offline
  }

  if (session.user.isArchived || session.user.status === "SUSPENDED" || session.user.status === "LOCKED") {
    return null;
  }

  const fiveMinsAgo = Date.now() - 5 * 60 * 1000;
  if (session.lastActiveAt.getTime() < fiveMinsAgo) {
    await prisma.authSession
      .update({
        where: { id: session.id },
        data: { lastActiveAt: new Date() },
      })
      .catch(() => undefined);
  }

  return {
    sessionId: session.id,
    userId: session.user.id,
    username: session.user.username,
    email: session.user.email,
    fullName: session.user.fullName,
    role: session.user.role,
    status: session.user.status,
    preferredLocale: session.user.preferredLocale,
    parentId: session.user.parentId,
    mustChangePassword: session.user.credential?.mustChangePassword ?? false,
  };
}

export async function getAuthenticatedActor(): Promise<AuthenticatedActor | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getAuthenticatedActorFromToken(rawToken);
}

export async function revokeSessionById(sessionId: string, userId: string): Promise<boolean> {
  const result = await prisma.authSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  if (result.count > 0) {
    try {
      const redis = getRedisClient();
      if (redis.status === "wait") await redis.connect();
      await redis.set(`odfun:revoked_session:${sessionId}`, "1", "EX", 7 * 24 * 3600);
    } catch {
      // DB revocation already succeeded
    }
    return true;
  }
  return false;
}

export async function revokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
  const sessions = await prisma.authSession.findMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
    },
    select: { id: true },
  });

  if (sessions.length === 0) return;

  await prisma.authSession.updateMany({
    where: { id: { in: sessions.map((s) => s.id) } },
    data: { revokedAt: new Date() },
  });

  try {
    const redis = getRedisClient();
    if (redis.status === "wait") await redis.connect();
    for (const s of sessions) {
      await redis.set(`odfun:revoked_session:${s.id}`, "1", "EX", 7 * 24 * 3600);
    }
  } catch {
    // DB revocation already persisted
  }
}
