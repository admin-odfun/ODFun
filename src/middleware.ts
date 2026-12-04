import { NextResponse, type NextRequest } from "next/server";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isAllowedCsrfOrigin(
  requestOrigin: string | null,
  requestReferer: string | null,
  expectedOrigins: string[]
): boolean {
  const candidate = requestOrigin
    ? requestOrigin.trim()
    : requestReferer
      ? (() => {
          try {
            return new URL(requestReferer).origin;
          } catch {
            return null;
          }
        })()
      : null;

  // Non-browser / server-to-server calls without Origin or Referer are allowed
  if (!candidate) return true;

  return expectedOrigins.some((allowed) => allowed === candidate);
}

export function middleware(request: NextRequest) {
  if (
    request.nextUrl.pathname.startsWith("/api/") &&
    MUTATING_METHODS.has(request.method.toUpperCase())
  ) {
    const allowedOrigins = [request.nextUrl.origin];
    const appUrl = process.env.APP_URL;
    if (appUrl) {
      try {
        allowedOrigins.push(new URL(appUrl).origin);
      } catch {
        // ignore invalid APP_URL
      }
    }

    const originHeader = request.headers.get("origin");
    const refererHeader = request.headers.get("referer");

    if (!isAllowedCsrfOrigin(originHeader, refererHeader, allowedOrigins)) {
      return NextResponse.json(
        {
          error: {
            code: "CSRF_ORIGIN_MISMATCH",
            message: "Cross-site mutating request blocked.",
            messageHiEn: "अमान्य स्रोत (Origin) से अनुरोध अस्वीकार किया गया।",
          },
        },
        { status: 403 }
      );
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
