import { beforeEach, describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";
import { resetServerEnvCacheForTests } from "@/lib/env";
import { Decimal, formatINR } from "@/lib/decimal";
import { sanitizeAuditState } from "@/server/audit/audit.service";
import { decryptAesGcm, encryptAesGcm, sha256Hex } from "@/server/auth/crypto-utils";
import { createGoogleAuthorizationRequest } from "@/server/auth/google";
import { GET as googleAuthGet } from "@/app/api/v1/auth/google/route";
import { verifyTotpCode } from "@/server/auth/mfa";
import {
  hashPasswordArgon2id,
  passwordPolicySchema,
  verifyPasswordArgon2id,
} from "@/server/auth/password";
import { consumeRateLimit, resetRateLimitForTests } from "@/server/auth/rate-limit";
import { getAllowedChildRole, ROLE_DASHBOARD_PATH, ROLE_LEVEL } from "@/server/rbac/hierarchy";

describe("Phase 3 Unit Tests — Security, Crypto, Hierarchy & Precision", () => {
  beforeEach(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL || "postgresql://odfun:odfun_dev_password@localhost:5432/odfun_dev?schema=public";
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET || "test-session-secret-at-least-32-chars-0123456789";
    process.env.MFA_ENCRYPTION_KEY =
      process.env.MFA_ENCRYPTION_KEY ||
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    resetServerEnvCacheForTests();
    await resetRateLimitForTests();
  });

  it("hashes and verifies passwords using Argon2id and enforces password policy", () => {
    expect(passwordPolicySchema.safeParse("short").success).toBe(false);
    expect(passwordPolicySchema.safeParse("alllowercase123").success).toBe(false);
    expect(passwordPolicySchema.safeParse("StrongPass123!").success).toBe(true);

    const hash = hashPasswordArgon2id("StrongPass123!");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(verifyPasswordArgon2id("StrongPass123!", hash)).toBe(true);
    expect(verifyPasswordArgon2id("WrongPass123!", hash)).toBe(false);
  });

  it("encrypts and decrypts MFA secrets with AES-256-GCM and hashes tokens deterministically", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const encrypted = encryptAesGcm(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptAesGcm(encrypted)).toBe(secret);
    expect(sha256Hex("abc")).toHaveLength(64);
  });

  it("validates RFC 6238 TOTP 6-digit codes", () => {
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: "OD Fun",
      label: "masteradmin",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret,
    });
    const code = totp.generate();
    expect(verifyTotpCode("masteradmin", secret.base32, code)).toBe(true);
    expect(verifyTotpCode("masteradmin", secret.base32, "000000")).toBe(false);
    expect(verifyTotpCode("masteradmin", secret.base32, "123")).toBe(false);
  });

  it("builds Google OAuth 2.0 PKCE request when configured and returns 503 when unconfigured", async () => {
    process.env.GOOGLE_CLIENT_ID = "";
    process.env.GOOGLE_CLIENT_SECRET = "";
    resetServerEnvCacheForTests();

    const unconfiguredRes = await googleAuthGet(new Request("http://localhost:3000/api/v1/auth/google"));
    expect(unconfiguredRes.status).toBe(503);
    expect((await unconfiguredRes.json()).error.code).toBe("GOOGLE_OAUTH_NOT_CONFIGURED");

    process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
    resetServerEnvCacheForTests();

    const req = createGoogleAuthorizationRequest();
    const url = new URL(req.authUrl);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBe(req.statePayload.state);

    const configuredRes = await googleAuthGet(new Request("http://localhost:3000/api/v1/auth/google"));
    expect(configuredRes.status).toBe(307);
    expect(configuredRes.headers.get("location")).toContain("https://accounts.google.com/o/oauth2/v2/auth");
  });

  it("redacts sensitive credentials from audit log payloads", () => {
    const sanitized = sanitizeAuditState({
      username: "agent_1",
      password: "MySecretPassword",
      nested: {
        secret: "TOTP_SECRET",
        tokenHash: "abc",
        role: "AGENT",
      },
    }) as Record<string, unknown>;

    expect(sanitized.username).toBe("agent_1");
    expect(sanitized.password).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).secret).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).tokenHash).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).role).toBe("AGENT");
  });

  it("enforces exact 5-level hierarchy ordering and dashboard routes without SUB_ADMIN", () => {
    expect(ROLE_LEVEL.MASTER_ADMIN).toBe(0);
    expect(ROLE_LEVEL.MASTER).toBe(1);
    expect(ROLE_LEVEL.SUPER_AGENT).toBe(2);
    expect(ROLE_LEVEL.AGENT).toBe(3);
    expect(ROLE_LEVEL.CLIENT).toBe(4);
    expect(getAllowedChildRole("MASTER_ADMIN")).toBe("MASTER");
    expect(getAllowedChildRole("MASTER")).toBe("SUPER_AGENT");
    expect(getAllowedChildRole("SUPER_AGENT")).toBe("AGENT");
    expect(getAllowedChildRole("AGENT")).toBe("CLIENT");
    expect(getAllowedChildRole("CLIENT")).toBeNull();
    expect(ROLE_DASHBOARD_PATH.CLIENT).toBe("/player/dashboard");
  });

  it("enforces rate limiting window limits", async () => {
    const r1 = await consumeRateLimit("unit:test", 2, 60);
    const r2 = await consumeRateLimit("unit:test", 2, 60);
    const r3 = await consumeRateLimit("unit:test", 2, 60);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
  });

  it("maintains exact fixed-point precision with decimal.js", () => {
    const a = new Decimal("0.1");
    const b = new Decimal("0.2");
    expect(a.plus(b).toFixed(4)).toBe("0.3000");
    expect(formatINR("125000.5")).toContain("1,25,000.50");
  });
});
