import { expect, test, type Page } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

async function loginAs(page: Page, identifier: string, expectedUrlPattern: string) {
  await page.goto("/login");
  await page.fill("input[name='identifier']", identifier);
  await page.fill("input[name='password']", DEV_PASSWORD);
  await page.click("button[type='submit']");
  await page.waitForURL(expectedUrlPattern);
}

async function logout(page: Page) {
  await page.evaluate(async () => {
    await fetch("/api/v1/auth/logout", { method: "POST" });
  });
}

test.describe("OD Fun Phase 6 — Hindi Commission Management & Statements", () => {
  test("renders Hindi /commissions for MASTER_ADMIN & AGENT and blocks PLAYER", async ({ page }) => {
    test.setTimeout(90_000);

    // 1. MASTER_ADMIN on Desktop
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAs(page, "masteradmin", "**/admin/dashboard");
    await page.click("a[href='/commissions']");
    await page.waitForURL("**/commissions");

    await expect(page.locator("h1").first()).toContainText("कमीशन प्रबंधन एवं विवरण");
    const adminBody = await page.locator("body").innerText();
    expect(adminBody).toContain("शुद्ध मैच कमीशन");
    expect(adminBody).toContain("शुद्ध सेशन कमीशन");
    expect(adminBody).toContain("शुद्ध कैसीनो कमीशन");
    expect(adminBody).not.toMatch(/₹|\bRs\.?\b|\bINR\b|Rupee/i);

    await page.click("button:has-text('कमीशन नीति प्रबंधन')");
    await expect(page.locator("body")).toContainText("डायरेक्ट डाउनलाइन कमीशन नीति");

    // 2. Mobile viewport check (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(2);
    await logout(page);

    // 3. PLAYER blocked from /commissions & API
    await loginAs(page, "player_a", "**/player/dashboard");
    await page.goto("/commissions");
    await page.waitForURL("**/player/dashboard");

    const apiStatus = await page.evaluate(async () => {
      const res = await fetch("/api/v1/commissions/statements");
      return res.status;
    });
    expect(apiStatus).toBe(403);
  });
});
