import { expect, test, type Page } from "@playwright/test";

const DEV_PASSWORD = process.env.SEED_DEV_PASSWORD || "OdFunDev@2026!";

async function assertNoCurrencySymbolsRendered(page: Page, routeLabel: string) {
  const bodyText = await page.evaluate(() => document.body.innerText);
  expect(bodyText, `Unexpected ₹ on ${routeLabel}`).not.toContain("₹");
  expect(bodyText, `Unexpected INR on ${routeLabel}`).not.toMatch(/\bINR\b/);
  expect(bodyText, `Unexpected Rs. on ${routeLabel}`).not.toMatch(/\bRs\.?\b/);
  expect(bodyText, `Unexpected Rupee on ${routeLabel}`).not.toMatch(/\bRupees?\b/i);
}

test.describe("OD Fun Phase 4.2.1 — Coin Wallet Transfer Integration & Global Coin-Only Display", () => {
  test("zero currency symbols across all authenticated routes and golden CoinIcon appears consistently", async ({
    page,
  }) => {
    await page.goto("/");
    await assertNoCurrencySymbolsRendered(page, "/");

    await page.goto("/login");
    await assertNoCurrencySymbolsRendered(page, "/login");

    await page.fill("input[name='identifier']", "masteradmin");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/admin/dashboard");

    for (const route of [
      "/admin/dashboard",
      "/wallet",
      "/coins",
      "/cash-transactions",
      "/cash-transactions/new",
      "/ledger",
      "/users",
      "/hierarchy",
      "/settings/security",
    ]) {
      await page.goto(route);
      await assertNoCurrencySymbolsRendered(page, route);
    }

    // Verify golden CoinIcon SVG renders visibly on Wallet & Coins
    await page.goto("/wallet");
    const coinSvgs = page.locator("svg[aria-hidden='true'] polygon");
    expect(await coinSvgs.count()).toBeGreaterThan(0);
  });

  test("agent_a transfers Coins directly into player_a's Game Wallet without approval; both share TXN-COIN ref and Cash totals stay isolated", async ({
    page,
  }) => {
    // 0. Ensure agent_a has >= 750 Coins via approved parent chain if needed
    await page.goto("/login");
    await page.fill("input[name='identifier']", "agent_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/agent/dashboard");

    const agentBal = await page.evaluate(async () => {
      const r = await fetch("/api/v1/wallet");
      const j = await r.json();
      return Number(j?.wallet?.availableBalance ?? 0);
    });

    if (agentBal < 750) {
      await page.evaluate(async (pwd) => {
        const alloc = async (
          user: string,
          childUsername: string,
          amount: string,
          suffix: string
        ) => {
          await fetch("/api/v1/auth/logout", { method: "POST" });
          await fetch("/api/v1/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ identifier: user, password: pwd }),
          });
          const wRes = await fetch("/api/v1/wallet?includeChildren=true");
          const wJson = await wRes.json();
          const child = (wJson.directChildren ?? []).find(
            (c: { username: string }) => c.username === childUsername
          );
          if (child) {
            await fetch("/api/v1/coins/allocate", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": `e2e-fund-${user}-${childUsername}-${Date.now()}-${suffix}`,
              },
              body: JSON.stringify({
                targetUserId: child.id,
                amount,
                direction: "ALLOCATE",
              }),
            });
          }
        };
        await alloc("masteradmin", "subadmin_a", "1000", "1");
        await alloc("subadmin_a", "master_a", "1000", "2");
        await alloc("master_a", "superagent_a", "1000", "3");
        await alloc("superagent_a", "agent_a", "1000", "4");
        await fetch("/api/v1/auth/logout", { method: "POST" });
      }, DEV_PASSWORD);

      await page.goto("/login");
      await page.fill("input[name='identifier']", "agent_a");
      await page.fill("input[name='password']", DEV_PASSWORD);
      await page.click("button[type='submit']");
      await page.waitForURL("**/agent/dashboard");
    }

    // 1. Capture agent_a's Cash summary before Coin transfer
    await page.goto("/cash-transactions");
    const cashPaidBefore = await page.getByTestId("cash-kpi-paid").textContent();

    // 2. Transfer 750 Coins from agent_a to direct child player_a on /coins
    await page.goto("/coins");
    const targetSelect = page.locator("#coin-target-select");
    const playerOption = await targetSelect
      .locator("option", { hasText: "@player_a" })
      .first()
      .getAttribute("value");
    expect(playerOption).toBeTruthy();
    await targetSelect.selectOption(playerOption!);

    await page.fill("#coin-amount-input", "750");
    await page.fill("#coin-remarks-input", "Phase 4.2.1 direct player coin transfer");
    await page.click("button[type='submit']");
    await page.getByTestId("confirm-coin-transfer-btn").click();

    const successBanner = page.getByTestId("coin-allocation-success");
    await expect(successBanner).toBeVisible();
    await expect(successBanner).toContainText("750.00 Coins");
    const successText = (await successBanner.textContent()) ?? "";
    const refMatch = successText.match(/TXN-COIN-\d{8}-[A-Z0-9]+/);
    expect(refMatch).not.toBeNull();
    const sharedCoinRef = refMatch![0];

    await expect(page.getByText("Coins Transferred / भेजे गए").first()).toBeVisible();
    await assertNoCurrencySymbolsRendered(page, "/coins");

    // Verify Cash KPI was NOT mutated by Coin transfer
    await page.goto("/cash-transactions");
    const cashPaidAfter = await page.getByTestId("cash-kpi-paid").textContent();
    expect(cashPaidAfter).toBe(cashPaidBefore);

    // 3. Logout and login as player_a -> verify immediate Coin credit, Gameplay Ready & same TXN-COIN ref
    await page.evaluate(async () => {
      await fetch("/api/v1/auth/logout", { method: "POST" });
    });
    await page.goto("/login");
    await page.fill("input[name='identifier']", "player_a");
    await page.fill("input[name='password']", DEV_PASSWORD);
    await page.click("button[type='submit']");
    await page.waitForURL("**/player/dashboard");

    await assertNoCurrencySymbolsRendered(page, "/player/dashboard");

    await page.goto("/wallet");
    await assertNoCurrencySymbolsRendered(page, "/wallet (CLIENT)");
    await expect(page.getByTestId("player-wallet-gameplay-ready")).toBeVisible();
    await expect(page.getByTestId("wallet-available-balance")).toContainText("Coins");
    await expect(page.getByTestId("wallet-coins-used")).toBeVisible();
    await expect(page.locator(`text=${sharedCoinRef} >> visible=true`).first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflow).toBe(false);
  });
});
