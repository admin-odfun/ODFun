import { expect, test } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

test.describe("OD Fun Phase 4.0 — Wallet, Coin Allocation, Ledger & Branch Isolation", () => {
  test("masteradmin allocates coins to subadmin_a via UI, inspects transaction detail & runs reconciliation on /ledger", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.fill("input[name='identifier']", "masteradmin");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/admin/dashboard");

    // Verify Wallet KPI & Wallet Page
    await page.goto("/wallet");
    await expect(page.getByTestId("wallet-available-balance")).toBeVisible();
    await expect(page.getByTestId("wallet-opening-balance")).toBeVisible();

    // Allocate 2500 coins to subadmin_a via /coins Confirmation Modal
    await page.goto("/coins");
    await expect(page.getByTestId("coins-parent-balance")).toBeVisible();

    const targetSelect = page.locator("#coin-target-select");
    const subAOption = targetSelect.locator("option", { hasText: "@subadmin_a" }).first();
    const subAVal = await subAOption.getAttribute("value");
    expect(subAVal).toBeTruthy();
    await targetSelect.selectOption(subAVal!);

    await page.fill("#coin-amount-input", "2500");
    await page.fill("#coin-remarks-input", "Playwright Phase 4 E2E allocation");
    await page.click("button[type='submit']");

    await page.getByTestId("confirm-coin-transfer-btn").click();
    const successBanner = page.getByTestId("coin-allocation-success");
    await expect(successBanner).toBeVisible();
    await expect(successBanner).toContainText("2,500.00");

    // Click View Receipt link -> /transactions/[id]
    await successBanner.locator("a").click();
    await page.waitForURL("**/transactions/**");
    const txUrl = page.url();
    await expect(page.getByText("DEBIT == CREDIT")).toBeVisible();

    // Check /ledger and run Reconciliation Check
    await page.goto("/ledger");
    await page.getByTestId("run-reconciliation-btn").click();
    await expect(page.getByText(/PASS \(0 discrepancies\)/)).toBeVisible();

    // Verify subadmin_b (other branch) receives 403 / unavailable on Branch A's transaction
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });

    await page.goto("/login");
    await page.fill("input[name='identifier']", "subadmin_b");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/sub-admin/dashboard");

    const apiForbiddenStatus = await page.evaluate(async (id) => {
      const res = await fetch(`/api/v1/wallet/${id}`);
      return res.status;
    }, subAVal!);
    expect(apiForbiddenStatus).toBe(403);

    await page.goto(txUrl);
    await expect(page.getByText(/Transaction Unavailable/i)).toBeVisible();
  });

  test("subadmin_a views received coins on mobile viewport (390x844) and opens /wallet & /coins without overflow", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();

    await page.goto("/login");
    await page.fill("input[name='identifier']", "subadmin_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/sub-admin/dashboard");

    for (const path of ["/wallet", "/coins", "/ledger"]) {
      await page.goto(path);
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(hasOverflow).toBe(false);
    }

    await context.close();
  });
});
