import { describe, expect, it } from "vitest";
import { Decimal } from "@/lib/decimal";
import {
  CasinoCommissionStrategy,
  MatchCommissionStrategy,
  SessionCommissionStrategy,
  calculateDifferentialCommission,
  type CommissionSnapshotNode,
} from "@/server/finance/commission.service";
import { parseCommissionPercentage } from "@/server/finance/commission-policy.service";

describe("Phase 6 Unit Tests — Match & Session Commission Engine", () => {
  it("MatchCommissionStrategy applies ONLY to LOST MATCH bets using |playerNetPl| (Net Loss)", () => {
    const lostBack = MatchCommissionStrategy.evaluateBasis({
      betType: "MATCH",
      status: "LOST",
      stake: new Decimal("1000.0000"),
      playerNetPl: new Decimal("-1000.0000"),
    });
    expect(lostBack.eligible).toBe(true);
    expect(lostBack.basisAmount.toFixed(4)).toBe("1000.0000");

    // LAY bet where liability/net loss differs from stake
    const lostLay = MatchCommissionStrategy.evaluateBasis({
      betType: "MATCH",
      status: "LOST",
      stake: new Decimal("1000.0000"),
      playerNetPl: new Decimal("-550.0000"),
    });
    expect(lostLay.eligible).toBe(true);
    expect(lostLay.basisAmount.toFixed(4)).toBe("550.0000");

    // Winning, Void, Cancelled, Open must generate 0 Match Commission
    for (const status of ["WON", "VOID", "CANCELLED", "OPEN"] as const) {
      const res = MatchCommissionStrategy.evaluateBasis({
        betType: "MATCH",
        status,
        stake: new Decimal("1000.0000"),
        playerNetPl: status === "WON" ? new Decimal("950.0000") : new Decimal("0.0000"),
      });
      expect(res.eligible).toBe(false);
      expect(res.basisAmount.toFixed(4)).toBe("0.0000");
    }
  });

  it("SessionCommissionStrategy applies to BOTH WON and LOST SESSION bets using Stake", () => {
    const wonSession = SessionCommissionStrategy.evaluateBasis({
      betType: "SESSION",
      status: "WON",
      stake: new Decimal("750.0000"),
      playerNetPl: new Decimal("750.0000"),
    });
    expect(wonSession.eligible).toBe(true);
    expect(wonSession.basisAmount.toFixed(4)).toBe("750.0000");

    const lostSession = SessionCommissionStrategy.evaluateBasis({
      betType: "SESSION",
      status: "LOST",
      stake: new Decimal("1250.5000"),
      playerNetPl: new Decimal("-1250.5000"),
    });
    expect(lostSession.eligible).toBe(true);
    expect(lostSession.basisAmount.toFixed(4)).toBe("1250.5000");

    for (const status of ["VOID", "CANCELLED", "OPEN"] as const) {
      const res = SessionCommissionStrategy.evaluateBasis({
        betType: "SESSION",
        status,
        stake: new Decimal("500.0000"),
        playerNetPl: null,
      });
      expect(res.eligible).toBe(false);
      expect(res.basisAmount.toFixed(4)).toBe("0.0000");
    }
  });

  it("CasinoCommissionStrategy applies to BOTH WON and LOST CASINO bets using Stake/Turnover", () => {
    const wonCasino = CasinoCommissionStrategy.evaluateBasis({
      betType: "CASINO",
      status: "WON",
      stake: new Decimal("500.0000"),
      playerNetPl: new Decimal("450.0000"),
    });
    expect(wonCasino.eligible).toBe(true);
    expect(wonCasino.basisAmount.toFixed(4)).toBe("500.0000");

    const lostCasino = CasinoCommissionStrategy.evaluateBasis({
      betType: "CASINO",
      status: "LOST",
      stake: new Decimal("250.0000"),
      playerNetPl: new Decimal("-250.0000"),
    });
    expect(lostCasino.eligible).toBe(true);
    expect(lostCasino.basisAmount.toFixed(4)).toBe("250.0000");

    for (const status of ["VOID", "CANCELLED", "OPEN"] as const) {
      const res = CasinoCommissionStrategy.evaluateBasis({
        betType: "CASINO",
        status,
        stake: new Decimal("100.0000"),
        playerNetPl: null,
      });
      expect(res.eligible).toBe(false);
      expect(res.basisAmount.toFixed(4)).toBe("0.0000");
    }
  });

  it("calculates exact Decimal.js differential pairwise hops and zero-sum distributions", () => {
    const chain: CommissionSnapshotNode[] = [
      {
        userId: "u-admin",
        username: "masteradmin",
        role: "MASTER_ADMIN",
        entitlementId: null,
        grantedCommPct: "100.0000",
        retainedDifferentialPct: "97.0000",
      },
      {
        userId: "u-master",
        username: "master1",
        role: "MASTER",
        entitlementId: "e-1",
        grantedCommPct: "3.0000",
        retainedDifferentialPct: "1.0000",
      },
      {
        userId: "u-sa",
        username: "sa1",
        role: "SUPER_AGENT",
        entitlementId: "e-2",
        grantedCommPct: "2.0000",
        retainedDifferentialPct: "0.7500",
      },
      {
        userId: "u-agent",
        username: "agent1",
        role: "AGENT",
        entitlementId: "e-3",
        grantedCommPct: "1.2500",
        retainedDifferentialPct: "1.2500",
      },
    ];

    const calc = calculateDifferentialCommission(chain, new Decimal("1000.0000"));
    expect(calc.totalCommission.toFixed(4)).toBe("30.0000");
    expect(calc.hops).toHaveLength(3);
    expect(calc.hops[0]!.amount.toFixed(4)).toBe("30.0000"); // MASTER_ADMIN -> MASTER (3%)
    expect(calc.hops[1]!.amount.toFixed(4)).toBe("20.0000"); // MASTER -> SA (2%)
    expect(calc.hops[2]!.amount.toFixed(4)).toBe("12.5000"); // SA -> AGENT (1.25%)

    const byRole = Object.fromEntries(calc.distributions.map((d) => [d.role, d.amount.toFixed(4)]));
    expect(byRole.MASTER_ADMIN).toBe("-30.0000");
    expect(byRole.MASTER).toBe("10.0000");
    expect(byRole.SUPER_AGENT).toBe("7.5000");
    expect(byRole.AGENT).toBe("12.5000");

    const sum = calc.distributions.reduce((acc, d) => acc.plus(d.amount), new Decimal(0));
    expect(sum.toFixed(4)).toBe("0.0000");
  });

  it("parseCommissionPercentage validates 0-100 with up to 4 decimals", () => {
    expect(parseCommissionPercentage("2.5").toFixed(4)).toBe("2.5000");
    expect(parseCommissionPercentage(0).toFixed(4)).toBe("0.0000");
    expect(parseCommissionPercentage(100).toFixed(4)).toBe("100.0000");
    expect(() => parseCommissionPercentage(-1)).toThrow();
    expect(() => parseCommissionPercentage(100.0001)).toThrow();
    expect(() => parseCommissionPercentage("1.12345")).toThrow();
  });
});
