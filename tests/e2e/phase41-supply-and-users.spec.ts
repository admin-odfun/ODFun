import { expect, test } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

test.describe("OD Fun Phase 4.1 — Master Admin Coin Supply, Google Hold & Hierarchical User Management", () => {
  test("Google Sign-In is hidden on /login; MASTER_ADMIN adds coins on /wallet, verifies /ledger reconciliation, and allocates on /coins", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByText(/Continue with Google/i)).toHaveCount(0);

    await page.fill("input[name='identifier']", "masteradmin");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/admin/dashboard");

    // Open /wallet and add 10,000 Coins via Add Coins modal
    await page.goto("/wallet");
    await page.getByTestId("open-add-coins-btn").click();
    await page.fill("#supply-amount-input", "10000");
    await page.fill("#supply-reason-input", "Playwright Phase 4.1 reserve");
    await page.getByTestId("review-supply-btn").click();
    await page.getByTestId("confirm-add-coins-btn").click();

    const supplySuccess = page.getByTestId("coin-supply-success");
    await expect(supplySuccess).toBeVisible();
    await expect(supplySuccess).toContainText("10,000.00");
    await expect(supplySuccess).toContainText("TXN-SUP-");
    await expect(page.getByTestId("coin-supply-history-card")).toBeVisible();

    // Verify /ledger reconciliation still PASS (0 discrepancies)
    await page.goto("/ledger");
    await page.getByTestId("run-reconciliation-btn").click();
    await expect(page.getByText(/PASS \(0 विसंगतियाँ\)/)).toBeVisible();

    // Allocate 1,000 of those coins directly to master_a on /coins
    await page.goto("/coins");
    const targetSelect = page.locator("#coin-target-select");
    const masterAVal = await targetSelect.locator("option", { hasText: "@master_a" }).first().getAttribute("value");
    await targetSelect.selectOption(masterAVal!);
    await page.fill("#coin-amount-input", "1000");
    await page.click("button[type='submit']");
    await page.getByTestId("confirm-coin-transfer-btn").click();
    await expect(page.getByTestId("coin-allocation-success")).toBeVisible();
  });

  test("master_a does NOT see Add Coins on /wallet, creates a direct-child SUPER_AGENT with first-login change & filters/resets cleanly on mobile & desktop", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();

    await page.goto("/login");
    await page.fill("input[name='identifier']", "master_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/master/dashboard");

    // Verify master_a CANNOT see Add Coins on /wallet
    await page.goto("/wallet");
    await expect(page.getByTestId("wallet-available-balance")).toBeVisible();
    await expect(page.getByTestId("open-add-coins-btn")).toHaveCount(0);
    await expect(page.getByTestId("coin-supply-history-card")).toHaveCount(0);

    // Open /users on mobile and verify zero horizontal overflow
    await page.goto("/users");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false);

    // Open Create User form -> verify only SUPER_AGENT appears in role selector
    await page.getByTestId("toggle-create-user-btn").click();
    const roleOptions = await page.locator("#child-role-select option").allTextContents();
    expect(roleOptions).toHaveLength(1);
    expect(roleOptions[0]).toMatch(/सुपर एजेंट/);

    const uniqueUser = `e2e_sup_${Date.now().toString().slice(-6)}`;
    const initPwd = "SuperInitPass123!";
    await page.fill("#child-username", uniqueUser);
    await page.fill("#child-fullname", "E2E Created Super Agent");
    await page.fill("#child-password", initPwd);
    await page.fill("#child-confirm-password", initPwd);
    await page.check("#child-must-change-pwd");
    await page.locator("[data-testid='create-user-card'] button[type='submit']").click();

    const createdCard = page.getByTestId("user-created-confirmation");
    await expect(createdCard).toBeVisible();
    await expect(createdCard).toContainText(`@${uniqueUser}`);

    // Filter downline by username and open Details + Reset Link + Suspend
    await page.getByTestId("users-search-input").fill(uniqueUser);
    await expect(page.getByText(`@${uniqueUser}`).first()).toBeVisible();

    await page.getByRole("button", { name: /^विवरण$/i }).first().click();
    await expect(page.getByRole("heading", { name: "उपयोगकर्ता विवरण" })).toBeVisible();
    await expect(page.getByText("@master_a").first()).toBeVisible();
    await page.getByRole("button", { name: "बंद करें" }).click();

    await page.getByRole("button", { name: /रीसेट/i }).first().click();
    await page.getByTestId("confirm-pwd-reset-btn").click();
    await expect(page.getByTestId("admin-reset-result-card")).toBeVisible();
    await page.locator("[data-testid='admin-reset-result-card'] button", { hasText: "बंद करें" }).click();

    // First-login login -> redirected to /settings/security?forcePasswordChange=1 -> change password
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", uniqueUser);
    await page.fill("input[name='password']", initPwd);
    await page.click("button[type='submit']");
    await page.waitForURL("**/settings/security?forcePasswordChange=1");

    const updatedPwd = "UpdatedSuperPass123!";
    await page.fill("#change-current-pwd", initPwd);
    await page.fill("#change-new-pwd", updatedPwd);
    await page.fill("#change-confirm-pwd", updatedPwd);
    await page.click("button:has-text('पासवर्ड अपडेट करें')");
    await expect(page.getByTestId("force-password-change-banner")).toHaveCount(0);

    // Log back in as master_a, suspend uniqueUser via Confirmation modal, verify suspended login rejected
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "master_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/master/dashboard");

    await page.goto("/users");
    await page.getByTestId("users-search-input").fill(uniqueUser);
    await expect(page.getByText(`@${uniqueUser}`).first()).toBeVisible();
    await page.getByRole("button", { name: /निलंबित करें/i }).first().click();
    await page.getByTestId("confirm-status-update-btn").click();
    await expect(page.getByRole("button", { name: /सक्रिय करें/i }).first()).toBeVisible();

    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", uniqueUser);
    await page.fill("input[name='password']", updatedPwd);
    await page.click("button[type='submit']");
    await expect(page.locator("[role='alert']")).toBeVisible();

    await context.close();
  });
});
