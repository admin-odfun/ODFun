import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordPolicySchema } from "@/server/auth/password";
import { completePasswordReset } from "@/server/auth/password-reset";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { clearSessionCookie, extractRequestMeta } from "@/server/auth/session";
import { jsonError } from "@/server/rbac/guards";

const resetSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: passwordPolicySchema,
});

export async function POST(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);
  const rl = await consumeRateLimit(`pwdreset-complete:ip:${meta.ipAddress ?? "unknown"}`, 10, 300);
  if (!rl.allowed) {
    return jsonError(429, "RATE_LIMITED", "Too many attempts.", "बहुत अधिक प्रयास।", meta.requestId);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", meta.requestId);
  }

  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid password reset input.",
      "कृपया वैध टोकन और मजबूत नया पासवर्ड दर्ज करें।",
      meta.requestId
    );
  }

  const res = await completePasswordReset(parsed.data.token, parsed.data.newPassword, meta);
  if (!res.success) {
    return jsonError(
      400,
      "INVALID_RESET_TOKEN",
      res.error ?? "Invalid or expired reset token.",
      "रीसेट टोकन गलत या समाप्त हो चुका है।",
      meta.requestId
    );
  }

  const response = NextResponse.json({ reset: true });
  clearSessionCookie(response);
  return response;
}
