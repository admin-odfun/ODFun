import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedActor } from "@/server/auth/session";
import { formatCoins, formatCoinsWithUnit } from "@/components/finance/format-helpers";

const mockUserFindUnique = vi.fn();
const mockLedgerGroupBy = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: (...args: unknown[]) => mockUserFindUnique(...args),
    },
    ledgerEntry: {
      groupBy: (...args: unknown[]) => mockLedgerGroupBy(...args),
    },
  },
}));

import { getWalletSummaryForActor } from "@/server/finance/wallet.service";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("Phase 4.2.1 Unit Tests — Global Coin-Only Display, Coin Formatter & Player Wallet", () => {
  beforeEach(() => {
    mockUserFindUnique.mockReset();
    mockLedgerGroupBy.mockReset();
  });

  it("formats coin amounts accurately without ₹, Rs., or INR suffixes", () => {
    expect(formatCoins("1000", 2)).toBe("1,000.00");
    expect(formatCoins("25000", 0)).toBe("25,000");
    expect(formatCoins("1250.5", 2)).toBe("1,250.50");
    expect(formatCoins("-10000.25", 2)).toBe("-10,000.25");
    expect(formatCoinsWithUnit("10000", 2)).toBe("10,000.00 Coins");

    for (const out of [
      formatCoins("100000", 2),
      formatCoinsWithUnit("100000", 2),
    ]) {
      expect(out).not.toMatch(/₹|INR|Rupee|\bRs\.?/i);
    }
  });

  it("computes Player Wallet coinsUsed & COINS unit cleanly without INR/Rupee", async () => {
    const clientId = "11111111-1111-4111-8111-111111111111";
    const clientActor: AuthenticatedActor = {
      sessionId: "sess-cli",
      userId: clientId,
      username: "player_a",
      email: "player_a@odfun.local",
      fullName: "Player A",
      role: "CLIENT",
      status: "ACTIVE",
      preferredLocale: "hi-en",
      parentId: "22222222-2222-4222-8222-222222222222",
    };

    mockUserFindUnique.mockResolvedValueOnce({
      id: clientId,
      username: "player_a",
      fullName: "Player A",
      role: "CLIENT",
      status: "ACTIVE",
      account: {
        userId: clientId,
        availableCoins: "0.0000",
        walletBalance: "750.0000",
        exposureLocked: "250.0000",
        version: BigInt(1),
        updatedAt: new Date("2026-12-04T00:00:00.000Z"),
      },
    });

    mockLedgerGroupBy.mockResolvedValueOnce([
      { direction: "CREDIT", category: "COIN_ALLOCATION", _sum: { amount: "1000.0000" } },
      { direction: "DEBIT", category: "BET_LOCK", _sum: { amount: "250.0000" } },
    ]);

    const summary = await getWalletSummaryForActor(clientActor);
    expect(summary.currency).toBe("COINS");
    expect(summary.coinParity).toBe("Coins Only");
    expect(summary.bucket).toBe("WALLET");
    expect(summary.availableBalance).toBe("750.0000");
    expect(summary.exposureLocked).toBe("250.0000");
    expect(summary.coinsReceived).toBe("1000.0000");
    expect(summary.coinsUsed).toBe("250.0000");
    expect(summary.isBalanced).toBe(true);
  });

  it("ensures zero user-facing ₹, Rs., INR, or Rupee strings exist across UI components and pages", () => {
    const uiRoots = [
      path.join(process.cwd(), "src", "components"),
      path.join(process.cwd(), "src", "app"),
    ];

    const files = uiRoots.flatMap((root) => collectSourceFiles(root));
    expect(files.length).toBeGreaterThan(10);

    const violations: string[] = [];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        // Skip internal developer documentation comments inside CoinIcon/format-helpers explaining the rule
        if (
          trimmed.startsWith("*") ||
          trimmed.startsWith("//") ||
          trimmed.startsWith("/*")
        ) {
          return;
        }
        if (/₹|\bINR\b|Rupee|rupee|\bRs\.?\b/.test(line)) {
          violations.push(`${path.relative(process.cwd(), file)}:${idx + 1}: ${trimmed}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });
});
