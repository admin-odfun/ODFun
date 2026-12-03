import { NextResponse } from "next/server";
import { z } from "zod";
import { createPasswordResetRequest } from "@/server/auth/password-reset";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { extractRequestMeta } from "@/server/auth/session";
import { jsonError } from "@/server/rbac/guards";

const forgotSchema = z.object({
  identifier: z.string().trim().min(2).max(255),
});

export async function POST(request: Request): Promise<NextResponse> {
  const meta = extractRequestMeta(request.headers);
  const rl = await consumeRateLimit(`pwdreset:ip:${meta.ipAddress ?? "unknown"}`, 10, 300);
  if (!rl.allowed) {
    return jsonError(
      429,
      "RATE_LIMITED",
      "Too many password reset requests. Please try later.",
      "बहुत अधिक अनुरोध। कृपया कुछ समय बाद प्रयास करें।",
      meta.requestId
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", meta.requestId);
  }

  const parsed = forgotSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Enter a valid username or email.",
      "सही Username या Email दर्ज करें।",
      meta.requestId
    );
  }

  await createPasswordResetRequest(parsed.data.identifier, meta);

  // Generic response prevents account enumeration; token is never exposed to client.
  return NextResponse.json({
    ok: true,
    message: "If an eligible account exists, password reset instructions have been issued.",
    messageHiEn: "यदि संबंधित अकाउंट मौजूद है, तो पासवर्ड रीसेट प्रक्रिया भेज दी गई है।",
  });
}
