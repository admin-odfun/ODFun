import { NextResponse } from "next/server";
import { UserRole, UserStatus } from "@prisma/client";
import { z } from "zod";
import { passwordPolicySchema } from "@/server/auth/password";
import { jsonError, requireAuthGuard } from "@/server/rbac/guards";
import {
  createDirectChildUser,
  getAllowedChildRole,
  HierarchyForbiddenError,
  listAuthorizedDownlineUsers,
} from "@/server/rbac/hierarchy";

const createUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[a-zA-Z0-9_.-]+$/, "Username may only contain letters, digits, _, ., -"),
    email: z.string().trim().email().optional().nullable(),
    phone: z.string().trim().min(6).max(20).optional().nullable(),
    fullName: z.string().trim().min(2).max(120),
    password: passwordPolicySchema,
    confirmPassword: z.string().min(1).max(128).optional(),
    role: z.nativeEnum(UserRole),
    preferredLocale: z.enum(["hi-en", "en"]).optional(),
    mustChangePassword: z.boolean().optional(),
  })
  .refine((d) => d.confirmPassword === undefined || d.password === d.confirmPassword, {
    message: "Initial password and confirm password do not match.",
    path: ["confirmPassword"],
  });

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "SUB_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const roleParam = url.searchParams.get("role");
  const statusParam = url.searchParams.get("status");
  const search = url.searchParams.get("search") ?? undefined;
  const page = Number(url.searchParams.get("page") ?? "1");
  const limit = Number(url.searchParams.get("limit") ?? "20");

  const role =
    roleParam && Object.values(UserRole).includes(roleParam as UserRole)
      ? (roleParam as UserRole)
      : undefined;
  const status =
    statusParam && Object.values(UserStatus).includes(statusParam as UserStatus)
      ? (statusParam as UserStatus)
      : undefined;

  const result = await listAuthorizedDownlineUsers(guard.ctx.actor, {
    search,
    role,
    status,
    page: Number.isFinite(page) ? page : 1,
    limit: Number.isFinite(limit) ? limit : 20,
  });

  const allowedChildRole = getAllowedChildRole(guard.ctx.actor.role);
  return NextResponse.json({
    ...result,
    allowedChildRole,
    allowedRoles: allowedChildRole ? [allowedChildRole] : [],
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const guard = await requireAuthGuard(request, [
    "MASTER_ADMIN",
    "SUB_ADMIN",
    "MASTER",
    "SUPER_AGENT",
    "AGENT",
  ]);
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid JSON body.", "गलत JSON अनुरोध।", guard.ctx.meta.requestId);
  }

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid user creation payload.",
      "कृपया सभी आवश्यक जानकारी सही से भरें।",
      guard.ctx.meta.requestId
    );
  }

  try {
    const created = await createDirectChildUser(
      guard.ctx.actor,
      {
        username: parsed.data.username,
        email: parsed.data.email,
        phone: parsed.data.phone,
        fullName: parsed.data.fullName,
        password: parsed.data.password,
        role: parsed.data.role,
        preferredLocale: parsed.data.preferredLocale,
        mustChangePassword: parsed.data.mustChangePassword,
      },
      guard.ctx.meta
    );
    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    if (err instanceof HierarchyForbiddenError) {
      return jsonError(403, "ROLE_ESCALATION_FORBIDDEN", err.message, "यह रोल बनाने की अनुमति नहीं है।", guard.ctx.meta.requestId);
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return jsonError(
        409,
        "DUPLICATE_USER",
        "Username or email already exists.",
        "यह Username या Email पहले से मौजूद है।",
        guard.ctx.meta.requestId
      );
    }
    throw err;
  }
}
