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

test.describe("OD Fun Phase 8 — Hindi Financial Reports Hub & Role Isolation", () => {
  test("renders Hindi /reports across tabs on desktop & mobile and scopes PLAYER cleanly", async ({ page }) => {
    test.setTimeout(90_000);

    // 1. MASTER_ADMIN on Desktop
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAs(page, "masteradmin", "**/admin/dashboard");
    await page.click("a[href='/reports']");
    await page.waitForURL("**/reports");

    await expect(page.locator("h1").first()).toContainText("एकीकृत वित्तीय रिपोर्ट्स");
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).toContain("CSV डाउनलोड");
    expect(bodyText).toContain("माता-पिता / चाइल्ड विवरण");
    expect(bodyText).not.toMatch(/₹|\bRs\.?\b|\bINR\b|Rupee/i);

    await page.click("button:has-text('दिनांक / अवधि सारांश')");
    await expect(page.locator("body")).toContainText("दैनिक");

    await page.click("button:has-text('रिवर्सल रिपोर्ट')");
    await expect(page.locator("body")).toContainText("रिवर्सल Ref");

    // 2. Mobile 390x844 overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(2);
    await logout(page);

    // 3. PLAYER sees own /reports tabs but is blocked (403) from /api/v1/reports/parent-child
    await loginAs(page, "player_a", "**/player/dashboard");
    await page.goto("/reports");
    await expect(page.locator("h1").first()).toContainText("एकीकृत वित्तीय रिपोर्ट्स");
    const playerText = await page.locator("body").innerText();
    expect(playerText).not.toContain("माता-पिता / चाइल्ड विवरण");

    const pcStatus = await page.evaluate(async () => {
      const res = await fetch("/api/v1/reports/parent-child");
      return res.status;
    });
    expect(pcStatus).toBe(403);
  });
});
