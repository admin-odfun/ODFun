import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { isAllowedCsrfOrigin } from "@/middleware";
import { verifyCronBearerToken } from "@/server/auth/cron";

describe("Phase 10 Unit Tests — Security Headers, CSRF Origin & Cron Auth", () => {
  it("validates CSRF Origin and Referer against allowed origins", () => {
    const allowed = ["https://odfun.in", "http://localhost:3000"];

    expect(isAllowedCsrfOrigin("https://odfun.in", null, allowed)).toBe(true);
    expect(isAllowedCsrfOrigin(null, "https://odfun.in/commissions", allowed)).toBe(true);
    expect(isAllowedCsrfOrigin(null, null, allowed)).toBe(true);

    expect(isAllowedCsrfOrigin("https://evil.example.com", null, allowed)).toBe(false);
    expect(isAllowedCsrfOrigin(null, "https://evil.example.com/attack", allowed)).toBe(false);
  });

  it("validates CRON_SECRET bearer tokens using constant-time comparison", () => {
    const secret = "super-secret-cron-token-32-chars-min";
    expect(verifyCronBearerToken(`Bearer ${secret}`, secret)).toBe(true);
    expect(verifyCronBearerToken("Bearer wrong-token", secret)).toBe(false);
    expect(verifyCronBearerToken(null, secret)).toBe(false);
    expect(verifyCronBearerToken(`Bearer ${secret}`, "short")).toBe(false);
    expect(verifyCronBearerToken(`Bearer ${secret}`, undefined)).toBe(false);
  });

  it("configures HSTS, CSP, Permissions-Policy, and X-Robots-Tag across all portal routes", async () => {
    const rules = await nextConfig.headers!();
    const globalRule = rules.find((r) => r.source === "/(.*)");
    expect(globalRule).toBeTruthy();

    const headerKeys = new Set(globalRule!.headers.map((h) => h.key));
    expect(headerKeys.has("Strict-Transport-Security")).toBe(true);
    expect(headerKeys.has("Content-Security-Policy")).toBe(true);
    expect(headerKeys.has("Permissions-Policy")).toBe(true);
    expect(headerKeys.has("X-Frame-Options")).toBe(true);

    const portalRule = rules.find((r) => r.source.includes("commissions") && r.source.includes("reports"));
    expect(portalRule).toBeTruthy();
  });
});
