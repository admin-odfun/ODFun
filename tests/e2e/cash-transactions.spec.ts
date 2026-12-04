import { expect, test } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

test.describe("OD Fun Phase 4.2 — Cash Transaction Engine, Opposite Perspective, Reports & Coin Separation", () => {
  test("agent_a records Cash Paid to superagent_a (UPI), coin balance remains unchanged, and superagent_a sees Cash Received with same Ref ID", async ({
    page,
  }) => {
    // 1. Login as agent_a and record initial Coin Wallet balance
    await page.goto("/login");
    await page.fill("input[name='identifier']", "agent_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/agent/dashboard");

    await page.goto("/wallet");
    const coinBalBefore = await page.getByTestId("wallet-available-balance").textContent();

    // 2. Record ₹10,000 Cash Paid to direct parent superagent_a via /cash-transactions/new
    await page.goto("/cash-transactions/new");
    await page.getByTestId("cash-type-paid").click();

    const counterpartySelect = page.getByTestId("cash-counterparty-select");
    const parentVal = await counterpartySelect
      .locator("option", { hasText: "@superagent_a" })
      .first()
      .getAttribute("value");
    await counterpartySelect.selectOption(parentVal!);

    const uniqueRef = `UTR-E2E-${Date.now().toString().slice(-6)}`;
    await page.getByTestId("cash-amount-input").fill("10000");
    await page.getByTestId("cash-method-select").selectOption("UPI");
    await page.getByTestId("cash-external-ref-input").fill(uniqueRef);
    await page.getByTestId("cash-notes-input").fill("Playwright shared cash receipt");

    // Verify dual-perspective live preview
    await expect(page.getByTestId("cash-live-preview")).toContainText("@superagent_a sees");
    await expect(page.getByTestId("cash-live-preview")).toContainText("Cash Received");

    await page.getByTestId("cash-review-btn").click();
    await page.getByTestId("confirm-cash-submit-btn").click();

    const successBanner = page.getByTestId("cash-success-banner");
    await expect(successBanner).toBeVisible();
    const bannerText = (await successBanner.textContent()) ?? "";
    const refMatch = bannerText.match(/TXN-CASH-\d{8}-[A-Z0-9]+/);
    expect(refMatch).not.toBeNull();
    const sharedRef = refMatch![0];

    // 3. Check Cash Transaction History, Reports tabs & Coin Wallet Separation
    await page.goto("/cash-transactions");
    await expect(page.getByTestId("cash-status-disclosure")).toBeVisible();
    await page.getByTestId("cash-search-input").fill(sharedRef);
    await page.getByTestId("cash-apply-filters-btn").click();
    await expect(page.locator(`text=${sharedRef} >> visible=true`).first()).toBeVisible();
    await expect(page.locator("text=Cash Paid / भुगतान >> visible=true").first()).toBeVisible();

    // Switch through Cash Reports tabs
    await page.getByTestId("cash-tab-byMethod").click();
    await expect(page.locator("text=UPI >> visible=true").first()).toBeVisible();
    await page.getByTestId("cash-tab-byPair").click();
    await expect(page.locator("text=@superagent_a >> visible=true").first()).toBeVisible();
    await page.getByTestId("cash-tab-byDate").click();
    await page.getByTestId("cash-tab-history").click();

    // Open Shared Detail Page
    await page.locator(`a:has-text("${sharedRef}") >> visible=true`).first().click();
    await page.waitForURL("**/cash-transactions/*");
    await expect(page.getByTestId("cash-detail-ref")).toContainText(sharedRef);
    await expect(page.getByText(uniqueRef)).toBeVisible();

    // Verify Coin Wallet remained 100% unchanged
    await page.goto("/wallet");
    const coinBalAfter = await page.getByTestId("wallet-available-balance").textContent();
    expect(coinBalAfter).toBe(coinBalBefore);

    // 4. Logout & Login as Super Agent A -> MUST see Cash Received with EXACT SAME sharedRef!
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "superagent_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/super-agent/dashboard");

    await page.goto("/cash-transactions");
    await page.getByTestId("cash-search-input").fill(sharedRef);
    await page.getByTestId("cash-apply-filters-btn").click();
    await expect(page.locator(`text=${sharedRef} >> visible=true`).first()).toBeVisible();
    await expect(page.locator("text=Cash Received / प्राप्त >> visible=true").first()).toBeVisible();
  });

  test("mobile 390x844 Cash Received flow, filters, zero horizontal overflow & Branch B 403 isolation", async ({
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

    await page.goto("/cash-transactions/new");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false);

    await page.getByTestId("cash-type-received").click();
    const childSelect = page.getByTestId("cash-counterparty-select");
    const masterVal = await childSelect
      .locator("option", { hasText: "@master_a" })
      .first()
      .getAttribute("value");
    await childSelect.selectOption(masterVal!);

    await page.getByTestId("cash-amount-input").fill("2500");
    await page.getByTestId("cash-method-select").selectOption("BANK_TRANSFER");
    await page.getByTestId("cash-external-ref-input").fill("IMPS-MOBILE-001");
    await page.getByTestId("cash-review-btn").click();
    await page.getByTestId("confirm-cash-submit-btn").click();

    await expect(page.getByTestId("cash-success-banner")).toBeVisible();
    const text = (await page.getByTestId("cash-success-banner").textContent()) ?? "";
    const match = text.match(/TXN-CASH-\d{8}-[A-Z0-9]+/);
    expect(match).not.toBeNull();
    const sharedRef = match![0];

    await page.goto("/cash-transactions");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false);

    await page.getByTestId("cash-method-filter").selectOption("BANK_TRANSFER");
    await expect(page.locator(`text=${sharedRef} >> visible=true`).first()).toBeVisible();

    // Branch B isolation check against Master A's userId cash summary
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "subadmin_b");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/sub-admin/dashboard");

    const branchForbiddenStatus = await page.evaluate(async (ref) => {
      const res = await fetch(`/api/v1/cash/transactions/${encodeURIComponent(ref)}`);
      return res.status;
    }, sharedRef);
    expect(branchForbiddenStatus).toBe(403);

    await context.close();
  });
});
