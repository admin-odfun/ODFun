import { expect, test } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

test.describe("OD Fun Phase 4.3 — 5-Tier Hierarchy Removal of SUB_ADMIN & Configurable P&L Sharing", () => {
  test("blocks legacy SUB_ADMIN login & creation, verifies /sub-admin/dashboard removed, and checks configurable P&L Share flow with cap enforcement", async ({
    page,
  }) => {
    // 1. Legacy archived subadmin_a login MUST be rejected cleanly
    await page.goto("/login");
    await page.fill("input[name='identifier']", "subadmin_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await expect(page.locator("[role='alert']")).toBeVisible();

    // 2. Login as MASTER_ADMIN
    await page.fill("input[name='identifier']", "masteradmin");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/admin/dashboard");

    // 3. Verify /sub-admin/dashboard is removed (404) & UI displays MASTER direct creation
    const subRes = await page.request.get("/sub-admin/dashboard");
    expect(subRes.status()).toBe(404);

    await page.goto("/users");
    await page.getByTestId("toggle-create-user-btn").click();
    const roleOptions = await page.locator("#child-role-select option").allTextContents();
    expect(roleOptions).toHaveLength(1);
    expect(roleOptions[0]).toMatch(/Master/i);
    expect(roleOptions[0]).not.toMatch(/Sub Admin/i);

    // Attempting to submit role: "SUB_ADMIN" directly to API is rejected with 400
    const apiRejectSub = await page.evaluate(async (pwd) => {
      const res = await fetch("/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: `bad_sub_${Date.now()}`,
          fullName: "Rejected Sub Admin",
          password: pwd,
          confirmPassword: pwd,
          role: "SUB_ADMIN",
        }),
      });
      return res.status;
    }, DEV_PASSWORD);
    expect(apiRejectSub).toBe(400);

    // 4. Open /pl-shares on current viewport (covers mobile 390x844 & desktop 1280x800 cleanly)
    await page.goto("/pl-shares");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false);
    await expect(page.getByTestId("actor-pl-share")).toContainText("100.00%");

    // Configure master_a P&L Share to 68.00% (or click visible Edit button inside viewport)
    const editBtn = page.locator(
      "[data-testid='pl-child-card-master_a'] button, [data-testid='edit-pl-master_a']"
    );
    await editBtn.locator("visible=true").first().click();

    await page.getByTestId("pl-pct-input").fill("68");
    await page.getByTestId("pl-reason-input").fill("Phase 4.3 E2E policy verification");
    await page.getByTestId("pl-save-btn").click();

    await expect(page.getByText(/68\.00%/).first()).toBeVisible();

    // 5. Log in as master_a -> verify 68.00% cap enforced when granting to superagent_a
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });

    await page.goto("/login");
    await page.fill("input[name='identifier']", "master_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/master/dashboard");

    await page.goto("/pl-shares");
    await expect(page.getByTestId("actor-pl-share")).toContainText("68.00%");

    const editSuperBtn = page.locator(
      "[data-testid='pl-child-card-superagent_a'] button, [data-testid='edit-pl-superagent_a']"
    );
    await editSuperBtn.locator("visible=true").first().click();

    // Exceeding parent cap (85 > 68) shows inline error cleanly
    await page.getByTestId("pl-pct-input").fill("85");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByTestId("pl-save-error")).toContainText("68.00%");

    // Setting valid child share (42 <= 68) succeeds and writes audit trail
    await page.getByTestId("pl-pct-input").fill("42");
    await page.getByTestId("pl-reason-input").fill("Master to Super Agent split");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByText(/42\.00%/).first()).toBeVisible();
  });
});
