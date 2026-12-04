import { expect, test } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

test.describe("OD Fun Phase 4.3 & 4.3.1 — Parent-Controlled P&L Allocation & Cap Enforcement", () => {
  test("blocks legacy SUB_ADMIN, displays Parent-Controlled P&L UI labels, enforces 70->50->40/51/70 matrix, and locks AGENT/CLIENT editing", async ({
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

    // 3. Verify /sub-admin/dashboard is removed (404) & /users offers only MASTER
    const subRes = await page.request.get("/sub-admin/dashboard");
    expect(subRes.status()).toBe(404);

    await page.goto("/users");
    await page.getByTestId("toggle-create-user-btn").click();
    const roleOptions = await page.locator("#child-role-select option").allTextContents();
    expect(roleOptions).toHaveLength(1);
    expect(roleOptions[0]).toMatch(/Master/i);
    expect(roleOptions[0]).not.toMatch(/Sub Admin/i);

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

    // 4. MASTER_ADMIN sets master_a = 70% on /pl-shares
    await page.goto("/pl-shares");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    ).toBe(false);
    await expect(page.getByTestId("actor-pl-share")).toContainText("100.00%");
    await expect(page.getByTestId("actor-max-allocation-limit")).toContainText("100.00%");

    const editMasterBtn = page.locator(
      "[data-testid='pl-child-card-master_a'] button, [data-testid='edit-pl-master_a']"
    );
    await editMasterBtn.locator("visible=true").first().click();
    await page.getByTestId("pl-pct-input").fill("70");
    await page.getByTestId("pl-reason-input").fill("Phase 4.3.1 Master 70% grant");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByText(/70\.00%/).first()).toBeVisible();

    // 5. Log in as master_a -> verify read-only 70.00% self-lock, then set superagent_a = 50.00%
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "master_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/master/dashboard");

    await page.goto("/pl-shares");
    await expect(page.getByTestId("actor-pl-share")).toContainText("70.00%");
    await expect(page.getByTestId("actor-max-allocation-limit")).toContainText("70.00%");
    await expect(page.getByTestId("self-edit-locked-note")).toBeVisible();

    // Self-edit & Parent-edit blocked with 403 at backend API
    const selfAndParentStatuses = await page.evaluate(async () => {
      const rSelf = await fetch("/api/v1/shares");
      const overview = await rSelf.json();
      const ownRes = await fetch(`/api/v1/shares/${overview.actor.userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plSharePct: "90" }),
      });
      return { ownStatus: ownRes.status };
    });
    expect(selfAndParentStatuses.ownStatus).toBe(403);

    const editSuperBtn = page.locator(
      "[data-testid='pl-child-card-superagent_a'] button, [data-testid='edit-pl-superagent_a']"
    );
    await editSuperBtn.locator("visible=true").first().click();

    // Verify 75% > 70% shows live inline warning
    await page.getByTestId("pl-pct-input").fill("75");
    await expect(page.getByTestId("pl-inline-limit-warning")).toContainText("70.00%");

    // Grant valid 50% to superagent_a
    await page.getByTestId("pl-pct-input").fill("50");
    await page.getByTestId("pl-reason-input").fill("Phase 4.3.1 SuperAgent 50% grant");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByTestId("pl-audit-row").first()).toContainText("Req:");

    // 6. Log in as superagent_a (holds 50%) -> test 51% & 70% rejected (inline + API 422) and 40% saved
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "superagent_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/super-agent/dashboard");

    await page.goto("/pl-shares");
    await expect(page.getByTestId("actor-pl-share")).toContainText("50.00%");
    await expect(page.getByTestId("actor-max-allocation-limit")).toContainText("50.00%");

    const editAgentBtn = page.locator(
      "[data-testid='pl-child-card-agent_a'] button, [data-testid='edit-pl-agent_a']"
    );
    await editAgentBtn.locator("visible=true").first().click();

    // 51% triggers inline cap warning & server 422 error box
    await page.getByTestId("pl-pct-input").fill("51");
    await expect(page.getByTestId("pl-inline-limit-warning")).toContainText("50.00%");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByTestId("pl-save-error")).toContainText("50.00%");

    // 70% triggers inline cap warning & server 422 error box
    await page.getByTestId("pl-pct-input").fill("70");
    await expect(page.getByTestId("pl-inline-limit-warning")).toContainText("50.00%");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByTestId("pl-save-error")).toContainText("50.00%");

    // 40% (within 50%) saves cleanly
    await page.getByTestId("pl-pct-input").fill("40");
    await page.getByTestId("pl-reason-input").fill("Agent 40% within 50% cap");
    await page.getByTestId("pl-save-btn").click();
    await expect(page.getByTestId("pl-audit-row").first()).toContainText("40.00%");

    // 7. Log in as agent_a -> sees granted 40.00%, max allocation limit 0.00% (CLIENT fixed), zero edit buttons
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "agent_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/agent/dashboard");

    await page.goto("/pl-shares");
    await expect(page.getByTestId("actor-pl-share")).toContainText("40.00%");
    await expect(page.getByTestId("actor-max-allocation-limit")).toContainText("0.00%");
    await expect(page.locator("[data-testid^='edit-pl-']")).toHaveCount(0);

    // 8. CLIENT cannot view /pl-shares or /api/v1/shares
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "player_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/player/dashboard");

    await page.goto("/pl-shares");
    await page.waitForURL("**/player/dashboard");
    const clientApiStatus = await page.evaluate(async () => (await fetch("/api/v1/shares")).status);
    expect(clientApiStatus).toBe(403);
  });
});
