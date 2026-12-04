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

async function assertHindiDashboardAndNoOverflow(
  page: Page,
  expectedHeading: string,
  label: string
) {
  await expect(page.locator("h1").first()).toContainText(expectedHeading);
  const bodyText = await page.locator("body").innerText();
  expect(bodyText, `Mixed English fallback leaked on ${label}`).not.toContain("Switch to English");
  expect(bodyText, `Currency symbol leaked on ${label}`).not.toMatch(/₹|\bRs\.?\b|\bINR\b|Rupee/i);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(2);
}

test.describe("OD Fun Phase 5 — Hindi UI Standardization & 5 Role-Based Dashboards", () => {
  test("renders 100% Hindi landing page (5-स्तरीय पदानुक्रम) and all 5 role dashboards cleanly on mobile and desktop", async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // 1. Public Landing Page in Hindi with fixed 5-स्तरीय पदानुक्रम
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const homeText = await page.locator("body").innerText();
    expect(homeText).toContain("5-स्तरीय पदानुक्रम");
    expect(homeText).not.toContain("6-level");
    expect(homeText).not.toContain("6-Tier");

    // 2. MASTER_ADMIN Dashboard (Desktop 1280x800)
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAs(page, "masteradmin", "**/admin/dashboard");
    await assertHindiDashboardAndNoOverflow(page, "मास्टर एडमिन डैशबोर्ड", "MASTER_ADMIN desktop");
    await expect(page.getByText("समेकित प्लेटफ़ॉर्म पदानुक्रम संख्या")).toBeVisible();
    await expect(page.getByText("सिस्टम मिलान एवं सेटलमेंट अलर्ट")).toBeVisible();

    // 3. MASTER Dashboard
    await logout(page);
    await loginAs(page, "master_a", "**/master/dashboard");
    await assertHindiDashboardAndNoOverflow(page, "मास्टर डैशबोर्ड", "MASTER desktop");

    // 4. SUPER_AGENT Dashboard (Mobile 390x844)
    await logout(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "superagent_a", "**/super-agent/dashboard");
    await assertHindiDashboardAndNoOverflow(page, "सुपर एजेंट डैशबोर्ड", "SUPER_AGENT mobile");

    // 5. AGENT Dashboard (Mobile 390x844)
    await logout(page);
    await loginAs(page, "agent_a", "**/agent/dashboard");
    await assertHindiDashboardAndNoOverflow(page, "एजेंट डैशबोर्ड", "AGENT mobile");

    // 6. PLAYER Dashboard (Mobile 390x844)
    await logout(page);
    await loginAs(page, "player_a", "**/player/dashboard");
    await assertHindiDashboardAndNoOverflow(page, "खिलाड़ी डैशबोर्ड", "PLAYER mobile");
    await expect(page.getByText("लॉक एक्सपोज़र").first()).toBeVisible();
    await expect(page.getByText("हाल का बेट इतिहास व परिणाम")).toBeVisible();
  });
});
