import { expect, test } from "@playwright/test";
import * as OTPAuth from "otpauth";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

test.describe("OD Fun Phase 3 — Auth, MFA, RBAC & Responsive Flows", () => {
  test("public landing & login render cleanly without horizontal overflow", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("OD Fun —").first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflow).toBe(false);

    await page.goto("/login");
    await expect(page.locator("input[name='identifier']")).toBeVisible();
    await expect(page.locator("input[name='password']")).toBeVisible();
  });

  test("masteradmin logs in, checks /users & /hierarchy, enables TOTP MFA, verifies MFA login, and disables MFA", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.fill("input[name='identifier']", "masteradmin");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");

    await page.waitForURL("**/admin/dashboard");
    await expect(page.getByText("@masteradmin").first()).toBeVisible();

    // Navigate to Users & Hierarchy
    await page.goto("/users");
    await page.getByTestId("users-search-input").fill("master_a");
    await expect(page.locator("text=master_a >> visible=true").first()).toBeVisible();
    await page.getByTestId("users-search-input").fill("master_b");
    await expect(page.locator("text=master_b >> visible=true").first()).toBeVisible();

    await page.goto("/hierarchy");
    await expect(page.getByText("Scoped Nodes")).toBeVisible();

    // Enable 2FA on /settings/security
    await page.goto("/settings/security");
    await page.getByRole("button", { name: /2FA Enable|Enable 2FA/i }).click();

    const secretEl = page.locator("p.font-mono");
    await expect(secretEl).toBeVisible();
    const manualSecret = (await secretEl.innerText()).trim();

    const totp = new OTPAuth.TOTP({
      issuer: "OD Fun",
      label: "masteradmin",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(manualSecret),
    });

    await page.fill("input[placeholder='Enter 6-digit code']", totp.generate());
    await page.getByRole("button", { name: /Verify & Enable/i }).click();
    await expect(page.getByText(/Save these one-time backup codes/i)).toBeVisible();

    // Logout via API and verify MFA challenge on next login
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });

    await page.goto("/login");
    await page.fill("input[name='identifier']", "masteradmin");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");

    await page.waitForURL("**/login/mfa");
    await page.fill("input[name='code']", totp.generate());
    await page.click("button[type='submit']");

    await page.waitForURL("**/admin/dashboard");

    // Clean up: disable MFA so subsequent test runs remain deterministic
    await page.goto("/settings/security");
    await page.fill("#disable-pwd", DEV_PASSWORD);
    await page.getByRole("button", { name: /2FA Disable|Disable 2FA/i }).click();
    await expect(page.getByRole("button", { name: /2FA Enable|Enable 2FA/i })).toBeVisible();
  });

  test("RBAC enforces cross-branch isolation (HTTP 403) and role dashboard isolation", async ({
    page,
  }) => {
    // Login as master_a (top downline tier under MASTER_ADMIN)
    await page.goto("/login");
    await page.fill("input[name='identifier']", "master_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/master/dashboard");

    // Visiting /admin/dashboard redirects to own /master/dashboard
    await page.goto("/admin/dashboard");
    await page.waitForURL("**/master/dashboard");

    // On /users, master_a sees superagent_a (downline) but NEVER master_b (sibling branch)
    await page.goto("/users");
    await expect(page.getByTestId("users-search-input")).toBeVisible();
    await expect(page.getByText("master_b")).toHaveCount(0);
    await page.getByTestId("users-search-input").fill("superagent_a");
    await expect(page.locator("text=superagent_a >> visible=true").first()).toBeVisible();
    const searchMasterB = page.waitForResponse(
      (res) => res.url().includes("/api/v1/users") && res.url().includes("search=master_b")
    );
    await page.getByTestId("users-search-input").fill("master_b");
    await searchMasterB;
    await expect(page.getByText("master_b")).toHaveCount(0);

    // Direct API check: privilege escalation (trying to create MASTER as MASTER) -> 403
    const escStatus = await page.evaluate(async (pwd) => {
      const res = await fetch("/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "illegal_mst",
          fullName: "Illegal Master",
          password: pwd,
          role: "MASTER",
        }),
      });
      return res.status;
    }, DEV_PASSWORD);
    expect(escStatus).toBe(403);

    // Logout and login as player_a (CLIENT leaf role)
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });

    await page.goto("/login");
    await page.fill("input[name='identifier']", "player_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/player/dashboard");

    // CLIENT cannot access /api/v1/users or /api/v1/hierarchy/tree -> 403
    const clientApiStatuses = await page.evaluate(async () => {
      const u = await fetch("/api/v1/users");
      const h = await fetch("/api/v1/hierarchy/tree");
      return { usersStatus: u.status, treeStatus: h.status };
    });
    expect(clientApiStatuses.usersStatus).toBe(403);
    expect(clientApiStatuses.treeStatus).toBe(403);
  });
});
