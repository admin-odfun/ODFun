import { NextResponse } from "next/server";
import { createGoogleAuthorizationRequest } from "@/server/auth/google";
import { extractRequestMeta, OAUTH_STATE_COOKIE_NAME } from "@/server/auth/session";
import { jsonError } from "@/server/rbac/guards";

export async function GET(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);

  try {
    const { authUrl, statePayload } = createGoogleAuthorizationRequest();
    const response = NextResponse.redirect(authUrl);
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, JSON.stringify(statePayload), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 10 * 60,
    });
    return response;
  } catch {
    return jsonError(
      503,
      "GOOGLE_OAUTH_NOT_CONFIGURED",
      "Google Sign-In is not configured on this server.",
      "इस सर्वर पर Google Sign-In अभी कॉन्फ़िगर नहीं है।",
      meta.requestId
    );
  }
}
