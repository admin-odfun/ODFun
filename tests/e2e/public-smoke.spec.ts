import { expect, test } from "@playwright/test";

test.describe("OD Fun Phase 3 — Mobile & Desktop Public/Auth Smoke Tests", () => {
  test("landing, login, mfa, forgot-password, and robots.txt render without horizontal overflow", async ({
    page,
  }) => {
    for (const path of ["/", "/login", "/login/mfa", "/forgot-password", "/reset-password"]) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow, `Horizontal overflow detected on ${path}`).toBe(false);
    }

    await page.goto("/login");
    await expect(page.getByText("OD Fun में Sign In करें")).toBeVisible();
    await page.getByRole("button", { name: "Toggle language" }).click();
    await expect(page.getByText("Sign in to OD Fun")).toBeVisible();

    const robotsRes = await page.request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /admin/");
    expect(robotsText).toContain("Disallow: /api/");
  });
});
