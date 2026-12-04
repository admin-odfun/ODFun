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

async function assertNoCurrencySymbols(page: Page, contextLabel: string) {
  const bodyText = await page.locator("body").innerText();
  expect(bodyText, `Rupee symbol leaked on ${contextLabel}`).not.toMatch(/₹|\bRs\.?\b|\bINR\b|Rupee/i);
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth - window.innerWidth;
  });
  expect(overflow, `Horizontal overflow on ${contextLabel}`).toBeLessThanOrEqual(2);
}

test.describe("OD Fun Phase 4.4 — OPTION A Bet Snapshots, Differential P&L Settlement & PLAYER Role E2E", () => {
  test("executes full market create -> PLAYER bet placement -> mid-flight P&L change -> settle -> branch-scoped /pl-settlements UI without currency symbols", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const suffix = Date.now().toString().slice(-6);
    const eventTitle = `E2E IND vs ENG ${suffix}`;

    // 1. Desktop viewport check as MASTER_ADMIN: create open market on /pl-settlements
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAs(page, "masteradmin", "**/admin/dashboard");

    // Verify legacy CLIENT role is rejected with 400 on /api/v1/users
    const rejectLegacyClient = await page.evaluate(async (pwd) => {
      const res = await fetch("/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: `bad_cli_${Date.now()}`,
          fullName: "Legacy Client",
          password: pwd,
          confirmPassword: pwd,
          role: "CLIENT",
        }),
      });
      return res.status;
    }, DEV_PASSWORD);
    expect(rejectLegacyClient).toBe(400);

    await page.goto("/pl-settlements");
    await page.waitForLoadState("networkidle");
    await assertNoCurrencySymbols(page, "/pl-settlements (MASTER_ADMIN)");
    await assertNoHorizontalOverflow(page, "/pl-settlements desktop");

    await page.getByTestId("market-event-input").fill(eventTitle);
    await page.getByTestId("create-market-btn").click();
    await expect(page.getByText(eventTitle).first()).toBeVisible();

    // Logout & log in as PLAYER on mobile viewport (390x844)
    await logout(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "player_a", "**/player/dashboard");

    // Verify PLAYER cannot open /pl-settlements (redirected back to /player/dashboard)
    await page.goto("/pl-settlements");
    await page.waitForURL("**/player/dashboard");
    await assertNoHorizontalOverflow(page, "/player/dashboard mobile");

    // Place bet via /wallet UI as player_a
    await page.goto("/wallet");
    await page.waitForLoadState("networkidle");
    await assertNoCurrencySymbols(page, "/wallet (PLAYER)");
    await assertNoHorizontalOverflow(page, "/wallet PLAYER mobile");

    const optionValue = await page
      .locator("[data-testid='bet-market-select'] option")
      .filter({ hasText: eventTitle })
      .first()
      .getAttribute("value");
    expect(optionValue).toBeTruthy();

    await page.getByTestId("bet-market-select").selectOption(optionValue!);
    await page.getByTestId("bet-selection-input").fill("England");
    await page.getByTestId("bet-side-select").selectOption("BACK");
    await page.getByTestId("bet-odds-input").fill("2.00");
    await page.getByTestId("bet-stake-input").fill("100");
    await page.getByTestId("place-bet-btn").click();

    await expect(page.getByTestId("bet-place-success")).toBeVisible();

    // 3. Log in as superagent_a & change agent_a P&L AFTER bet placement (e.g. to 10%), then restore after test
    await logout(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginAs(page, "superagent_a", "**/super-agent/dashboard");
    await page.goto("/pl-shares");
    await page.waitForLoadState("networkidle");

    // Read agent_a original share via /api/v1/shares so we can restore it cleanly in finally
    const origAgentPct = await page.evaluate(async () => {
      const res = await fetch("/api/v1/shares");
      const json = (await res.json()) as {
        children: Array<{ username: string; plSharePct: string }>;
      };
      return json.children.find((c) => c.username === "agent_a")?.plSharePct ?? "30.00";
    });

    try {
      await page
        .locator("[data-testid='pl-child-card-agent_a'] button, [data-testid='edit-pl-agent_a']")
        .locator("visible=true")
        .first()
        .click();
      await page.getByTestId("pl-pct-input").fill("10");
      await page.getByTestId("pl-save-btn").click();
      await expect(page.getByTestId("pl-child-card-agent_a")).toContainText("10.00%");

      // 4. MASTER_ADMIN settles the market on /pl-settlements (India wins -> England BACK bet loses -100)
      await logout(page);
      await loginAs(page, "masteradmin", "**/admin/dashboard");
      await page.goto("/pl-settlements");
      await page.waitForLoadState("networkidle");

      await page.getByTestId("settle-market-select").selectOption(optionValue!);
      await page.getByTestId("settle-declared-input").fill("India Won");
      await page.getByTestId("settle-winner-input").fill("India");
      await page.getByTestId("settle-market-btn").click();

      await expect(page.getByTestId("pl-settle-success")).toBeVisible();
      await expect(page.getByText(eventTitle).first()).toBeVisible();
      await expect(page.getByText("100% मिलान सत्यापित").first()).toBeVisible();
      // Verify settled bet retained original placement snapshot % (NOT post-bet 10%)
      await expect(page.getByText(`${origAgentPct}%`).first()).toBeVisible();
      await assertNoCurrencySymbols(page, "/pl-settlements settled");

      // 5. Log in as agent_a on mobile (390x844) and verify strict branch scoping (zero upline rows)
      await logout(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await loginAs(page, "agent_a", "**/agent/dashboard");
      await page.goto("/pl-settlements");
      await page.waitForLoadState("networkidle");
      await assertNoCurrencySymbols(page, "/pl-settlements (AGENT mobile)");
      await assertNoHorizontalOverflow(page, "/pl-settlements AGENT mobile");

      await expect(page.getByText(eventTitle).first()).toBeVisible();
      await expect(page.getByText("@masteradmin").first()).toHaveCount(0);
      await expect(page.getByText("@master_a").first()).toHaveCount(0);
    } finally {
      // Restore agent_a's original P&L percentage cleanly
      await logout(page).catch(() => {});
      await loginAs(page, "superagent_a", "**/super-agent/dashboard").catch(() => {});
      await page.goto("/pl-shares").catch(() => {});
      await page
        .locator("[data-testid='pl-child-card-agent_a'] button, [data-testid='edit-pl-agent_a']")
        .locator("visible=true")
        .first()
        .click()
        .catch(() => {});
      await page.getByTestId("pl-pct-input").fill(origAgentPct).catch(() => {});
      await page.getByTestId("pl-save-btn").click().catch(() => {});
    }
  });
});
