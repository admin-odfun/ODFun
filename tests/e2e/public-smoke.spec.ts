import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/aa/.gemini/antigravity/brain/da999158-7472-4cfd-a31d-a62f608ac05d";

test.describe("OD Fun Phase 3 — Mobile & Desktop Public/Auth Smoke & Branding Tests", () => {
  test("landing, login, mfa, forgot-password, logo, 10% watermark, favicon & robots render cleanly", async ({
    page,
  }, testInfo) => {
    for (const path of ["/", "/login", "/login/mfa", "/forgot-password", "/reset-password"]) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow, `Horizontal overflow detected on ${path}`).toBe(false);
    }

    // Verify landing page header logo, watermark, and screenshot
    await page.goto("/");
    const landingLogo = page.locator("header img[alt='OD Fun Logo']");
    await expect(landingLogo).toBeVisible();
    expect(await landingLogo.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)).toBe(true);

    const watermark = page.getByTestId("odfun-center-watermark");
    await expect(watermark).toBeAttached();
    const wmStyles = await watermark.evaluate((el) => {
      const img = el.querySelector("img")!;
      return {
        zIndex: getComputedStyle(el).zIndex,
        pointerEvents: getComputedStyle(el).pointerEvents,
        opacity: getComputedStyle(img).opacity,
      };
    });
    expect(wmStyles.zIndex).toBe("5");
    expect(wmStyles.pointerEvents).toBe("none");
    expect(Number(wmStyles.opacity)).toBeCloseTo(0.1, 2);

    await page.screenshot({
      path: `${ARTIFACT_DIR}/landing-${testInfo.project.name}.png`,
      fullPage: false,
    });

    // Verify login page header logo, language toggle, and screenshot
    await page.goto("/login");
    await expect(page.locator("header img[alt='OD Fun Logo']")).toBeVisible();
    await expect(page.getByText("OD Fun में Sign In करें")).toBeVisible();
    await page.screenshot({
      path: `${ARTIFACT_DIR}/login-${testInfo.project.name}.png`,
      fullPage: false,
    });

    await page.getByRole("button", { name: "Toggle language" }).click();
    await expect(page.getByText("Sign in to OD Fun")).toBeVisible();

    // Verify uncropped favicons & robots.txt
    const iconRes = await page.request.get("/icon.png");
    expect(iconRes.status()).toBe(200);
    const favRes = await page.request.get("/favicon.ico");
    expect(favRes.status()).toBe(200);

    const robotsRes = await page.request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /admin/");
    expect(robotsText).toContain("Disallow: /api/");

    const healthRes = await page.request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    const healthJson = await healthRes.json();
    expect(healthJson.status).toBe("ok");
    expect(healthJson.checks.postgres).toBe("up");
    expect(healthJson.checks.redis).toBe("up");
  });
});
