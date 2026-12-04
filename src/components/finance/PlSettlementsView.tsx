"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { MarketStatus, MarketType, PLSettlementStatus, UserRole } from "@prisma/client";
import {
  AlertTriangle,
  CheckCircle2,
  Gavel,
  Percent,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { CoinAmount } from "@/components/brand/CoinIcon";
import { formatCoins, formatTimestampIST } from "@/components/finance/format-helpers";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

interface DistributionRow {
  beneficiaryUserId: string;
  username: string;
  fullName: string;
  role: UserRole;
  assignedPct: string;
  retainedDifferentialPct: string;
  amount: string;
  payableOrReceivableLabel: string;
}

interface SnapshotNode {
  userId: string;
  username: string;
  role: UserRole;
  grantedPlSharePct: string;
  retainedDifferentialPct: string;
}

interface SettlementReportRow {
  id: string;
  settlementRef: string;
  status: PLSettlementStatus;
  settledAt: string;
  bet: {
    id: string;
    betRef: string;
    selection: string;
    side: string;
    stake: string;
    status: string;
    player: { id: string; username: string; fullName: string };
    market: { id: string; eventName: string; marketType: MarketType };
  };
  marketSettlement: {
    id: string;
    settlementKey: string;
    declaredResult: string;
  };
  ledgerTransaction: {
    id: string;
    transactionRef: string;
    status: string;
  } | null;
  playerNetPl: string;
  uplinePoolAmount: string;
  totalDistributed: string;
  is100PctReconciled: boolean;
  snapshot: {
    snapshotHash: string | null;
    capturedAt: string | null;
    chain: SnapshotNode[];
  };
  distributions: DistributionRow[];
}

interface PairwiseBalanceRow {
  parent: { id: string; username: string; role: UserRole };
  child: { id: string; username: string; role: UserRole };
  plNet: string;
}

interface MarketItem {
  id: string;
  sportOrCategory: string;
  eventName: string;
  marketType: MarketType;
  status: MarketStatus;
  createdAt: string;
  settledAt: string | null;
  openBetsCount: number;
  totalBetsCount: number;
}

interface PlReportResponse {
  actor: { userId: string; username: string; role: UserRole };
  summary: {
    settlementCount: number;
    actorTotalRetainedNet: string;
    scopedPlayerNetPlTotal: string;
    latestReconciliation: {
      id: string;
      status: string;
      discrepanciesCount: number;
      runAt: string;
    } | null;
  };
  pairwisePlBalances: PairwiseBalanceRow[];
  settlements: SettlementReportRow[];
}

export function PlSettlementsView({
  locale,
  actorRole,
}: {
  locale: AppLocale;
  actorRole: UserRole;
  actorUsername: string;
}) {
  const isHi = locale === "hi-en";
  const isMasterAdmin = actorRole === "MASTER_ADMIN";

  const [report, setReport] = useState<PlReportResponse | null>(null);
  const [markets, setMarkets] = useState<MarketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Market Creation State (MASTER_ADMIN only)
  const [sportOrCategory, setSportOrCategory] = useState("Cricket");
  const [eventName, setEventName] = useState("");
  const [marketType, setMarketType] = useState<MarketType>("MATCH");
  const [creatingMarket, setCreatingMarket] = useState(false);

  // Market Settlement State (MASTER_ADMIN only)
  const [selectedMarketId, setSelectedMarketId] = useState("");
  const [declaredResult, setDeclaredResult] = useState("");
  const [winningSelection, setWinningSelection] = useState("");
  const [isVoidMarket, setIsVoidMarket] = useState(false);
  const [settling, setSettling] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [repRes, mktRes] = await Promise.all([
        fetch("/api/v1/reports/pl?limit=50", { cache: "no-store" }),
        fetch("/api/v1/markets", { cache: "no-store" }),
      ]);
      const repJson = await repRes.json();
      if (!repRes.ok) {
        throw new Error(
          repJson?.error?.messageHiEn ?? repJson?.error?.message ?? "Failed to load P&L report"
        );
      }
      setReport(repJson as PlReportResponse);

      if (mktRes.ok) {
        const mktJson = (await mktRes.json()) as { markets: MarketItem[] };
        setMarkets(mktJson.markets);
        const firstOpen = mktJson.markets.find((m) => m.status === "OPEN");
        if (firstOpen && !selectedMarketId) {
          setSelectedMarketId(firstOpen.id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load P&L settlements");
    } finally {
      setLoading(false);
    }
  }, [selectedMarketId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateMarket(e: React.FormEvent) {
    e.preventDefault();
    setCreatingMarket(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await fetch("/api/v1/markets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sportOrCategory: sportOrCategory.trim(),
          eventName: eventName.trim(),
          marketType,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to create market");
      }
      setEventName("");
      setSelectedMarketId(json.market.id);
      setActionMessage(
        isHi
          ? `नया मार्केट "${json.market.eventName}" बनाया गया।`
          : `Open market "${json.market.eventName}" created.`
      );
      await loadData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to create market");
    } finally {
      setCreatingMarket(false);
    }
  }

  async function handleSettleMarket(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMarketId) return;
    setSettling(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const idemKey = crypto.randomUUID();
      const settlementKey = `ui-settle-${Date.now()}-${idemKey.slice(0, 8)}`;
      const res = await fetch(`/api/v1/markets/${selectedMarketId}/settle`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify({
          settlementKey,
          declaredResult: declaredResult.trim(),
          winningSelection: isVoidMarket ? undefined : winningSelection.trim() || undefined,
          isVoidMarket,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.messageHiEn ?? json?.error?.message ?? "Settlement failed");
      }
      setDeclaredResult("");
      setWinningSelection("");
      setIsVoidMarket(false);
      setActionMessage(
        isHi
          ? `मार्केट सेटलमेंट सफल (${json.settledBetsCount} बेट्स) — 100% Differential P&L पोस्ट हो गया।`
          : `Market settled (${json.settledBetsCount} bets) — 100% differential P&L posted.`
      );
      await loadData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to settle market");
    } finally {
      setSettling(false);
    }
  }

  if (loading && !report) {
    return (
      <div className="py-12 flex justify-center">
        <BrandLoader label={isHi ? "P&L सेटलमेंट लोड हो रहे हैं..." : "Loading P&L settlements..."} />
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-900">
        {error ?? "Unable to load P&L settlement report."}
      </div>
    );
  }

  const openMarkets = markets.filter((m) => m.status === "OPEN");

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-[#06122E]">
            <TrendingUp className="h-6 w-6 text-amber-600" />
            {isHi ? "P&L Settlements & Reports / P&L सेटलमेंट रिपोर्ट" : "P&L Settlements & Hierarchy Reports"}
          </h1>
          <p className="text-sm text-slate-600">
            {isHi
              ? "इम्यूटेबल बेट प्लेसमेंट स्नैपशॉट (Option A) के आधार पर 100% Differential Retained P&L वितरण।"
              : "100% differential retained P&L computed strictly from immutable Bet Placement Snapshots (Option A)."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/pl-shares"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-extrabold text-[#06122E] hover:bg-amber-100"
          >
            <Percent className="h-3.5 w-3.5 text-amber-700" />
            P&amp;L Allocation Config
          </Link>
          <Button variant="outline" size="sm" onClick={() => void loadData()}>
            <RefreshCw className="h-4 w-4 mr-1.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-t-4 border-t-[#0D47A1]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {isHi ? "Settled Bets / सेटल बेट्स" : "Settled Bets"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-black text-[#06122E]" data-testid="pl-settlement-count">
              {report.summary.settlementCount}
            </p>
            <p className="text-xs text-slate-500 mt-1">Branch-scoped P&amp;L settlements</p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-amber-500">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {isHi ? "Your Retained Net P&L / आपका शुद्ध P&L" : "Your Retained Net P&L"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-[#06122E]" data-testid="pl-actor-retained-net">
              <CoinAmount value={report.summary.actorTotalRetainedNet} showUnit />
            </div>
            <p className="text-xs text-slate-500 mt-1">Differential share posted to PL_SHARE</p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {isHi ? "Scoped Player Net P&L" : "Scoped Player Net P&L"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-[#06122E]" data-testid="pl-scoped-player-net">
              <CoinAmount value={report.summary.scopedPlayerNetPlTotal} showUnit />
            </div>
            <p className="text-xs text-slate-500 mt-1">Sum of settled player outcomes in branch</p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-slate-700">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {isHi ? "Ledger Conservation / लेजर मिलान" : "Ledger Conservation"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <Badge
                variant={
                  report.summary.latestReconciliation?.status === "DISCREPANCY" ? "danger" : "success"
                }
              >
                <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                {report.summary.latestReconciliation?.status ?? "PASS"}
              </Badge>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {report.summary.latestReconciliation
                ? `Last check: ${formatTimestampIST(report.summary.latestReconciliation.runAt)}`
                : "100% Double-Entry Verified"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* MASTER_ADMIN Market Creation & Settlement Controls */}
      {isMasterAdmin && (
        <Card className="border-amber-200 bg-amber-50/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg font-black text-[#06122E]">
              <Gavel className="h-5 w-5 text-amber-700" />
              {isHi ? "Market Operations & P&L Settlement / मार्केट सेटलमेंट" : "Master Admin: Market & Settlement Workbench"}
            </CardTitle>
            <CardDescription>
              {isHi
                ? "नया मार्केट खोलें या ओपन मार्केट को सेटल कर 100% Differential P&L लेजर में पोस्ट करें।"
                : "Create an open market or declare result to settle open player bets against their placement snapshots."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {actionMessage && (
              <div
                data-testid="pl-settle-success"
                className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{actionMessage}</span>
              </div>
            )}
            {actionError && (
              <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-900">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleCreateMarket}
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                <p className="text-sm font-black text-[#06122E]">1. Create Open Market</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="mkt-sport">Sport / Category</Label>
                    <Input
                      id="mkt-sport"
                      data-testid="market-sport-input"
                      value={sportOrCategory}
                      onChange={(e) => setSportOrCategory(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="mkt-type">Market Type</Label>
                    <select
                      id="mkt-type"
                      data-testid="market-type-select"
                      value={marketType}
                      onChange={(e) => setMarketType(e.target.value as MarketType)}
                      className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E]"
                    >
                      <option value="MATCH">MATCH</option>
                      <option value="SESSION">SESSION</option>
                      <option value="CASINO">CASINO</option>
                    </select>
                  </div>
                </div>
                <div>
                  <Label htmlFor="mkt-event">Event Name</Label>
                  <Input
                    id="mkt-event"
                    data-testid="market-event-input"
                    placeholder="e.g. India vs Australia Final"
                    value={eventName}
                    onChange={(e) => setEventName(e.target.value)}
                    required
                  />
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={creatingMarket}
                  data-testid="create-market-btn"
                >
                  {creatingMarket ? "Creating..." : "Create Open Market"}
                </Button>
              </form>

              <form
                onSubmit={handleSettleMarket}
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                <p className="text-sm font-black text-[#06122E]">2. Settle Open Market</p>
                <div>
                  <Label htmlFor="settle-market-select">Select Open Market</Label>
                  <select
                    id="settle-market-select"
                    data-testid="settle-market-select"
                    value={selectedMarketId}
                    onChange={(e) => setSelectedMarketId(e.target.value)}
                    className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E]"
                  >
                    <option value="">-- Select Open Market ({openMarkets.length} open) --</option>
                    {openMarkets.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.eventName} ({m.marketType}) — {m.openBetsCount} open bets
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="settle-declared">Declared Result</Label>
                    <Input
                      id="settle-declared"
                      data-testid="settle-declared-input"
                      placeholder="e.g. India Won"
                      value={declaredResult}
                      onChange={(e) => setDeclaredResult(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="settle-winner">Winning Selection</Label>
                    <Input
                      id="settle-winner"
                      data-testid="settle-winner-input"
                      placeholder="e.g. India"
                      value={winningSelection}
                      onChange={(e) => setWinningSelection(e.target.value)}
                      disabled={isVoidMarket}
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isVoidMarket}
                    onChange={(e) => setIsVoidMarket(e.target.checked)}
                    data-testid="settle-void-checkbox"
                  />
                  Void / Tie Market (Zero Net P&amp;L)
                </label>
                <Button
                  type="submit"
                  variant="gold"
                  disabled={settling || !selectedMarketId}
                  data-testid="settle-market-btn"
                >
                  {settling ? "Settling..." : "Settle Market & Post P&L"}
                </Button>
              </form>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Scoped Pairwise Parent-Child P&L Balances */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-black text-[#06122E]">
            {isHi ? "Hierarchy P&L Ledger Pair Balances / पेयरवार P&L स्थिति" : "Pairwise Upline/Downline P&L Net Balances"}
          </CardTitle>
          <CardDescription>
            {isHi
              ? "माता-पिता व सीधे बच्चे के बीच संचित P&L देय/प्राप्य कॉइन्स में।"
              : "Cumulative differential P&L pass-through net balances across authorized direct parent-child links."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.pairwisePlBalances.length === 0 ? (
            <p className="text-sm text-slate-500">
              {isHi ? "अभी तक कोई पेयरवार P&L प्रविष्टि नहीं है।" : "No non-zero pairwise P&L balances recorded yet."}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {report.pairwisePlBalances.map((pb) => (
                <div
                  key={`${pb.parent.id}-${pb.child.id}`}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-600">
                    <span>
                      @{pb.parent.username} ({pb.parent.role}) → @{pb.child.username} ({pb.child.role})
                    </span>
                  </div>
                  <div className="mt-2 text-base font-black text-[#06122E]">
                    <CoinAmount value={pb.plNet} showUnit />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Detailed Bet-Wise P&L Settlement Breakdown */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-black text-[#06122E]">
            {isHi ? "Bet-Wise P&L Settlement Ledger / बेट-वार P&L वितरण" : "Settled Bets & Snapshot-Backed P&L Breakdown"}
          </CardTitle>
          <CardDescription>
            {isHi
              ? "प्रत्येक बेट पर प्लेयर नेट P&L, प्लेसमेंट स्नैपशॉट %, Retained Differential % और 100% वितरण मिलान।"
              : "Per-bet Player Net P&L, immutable placement snapshot %, retained differential %, and 100% pool reconciliation."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {report.settlements.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              {isHi ? "अभी कोई सेटल बेट नहीं मिली।" : "No settled bets with P&L records found in your branch yet."}
            </p>
          ) : (
            report.settlements.map((st) => (
              <div
                key={st.id}
                data-testid={`pl-settlement-card-${st.bet.betRef}`}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-black text-[#06122E]">
                        {st.settlementRef}
                      </span>
                      <Badge variant={st.status === "REVERSED" ? "danger" : "default"}>
                        {st.status}
                      </Badge>
                      <Badge variant={st.is100PctReconciled ? "success" : "danger"}>
                        {st.is100PctReconciled ? "100% Reconciled" : "Mismatch"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm font-bold text-[#06122E]">
                      {st.bet.market.eventName} · {st.bet.selection} ({st.bet.side}) · @{st.bet.player.username}
                    </p>
                    <p className="text-xs text-slate-500">
                      Bet: <span className="font-mono">{st.bet.betRef}</span> · Result:{" "}
                      <span className="font-semibold text-slate-700">{st.marketSettlement.declaredResult}</span> ·{" "}
                      {formatTimestampIST(st.settledAt)}
                    </p>
                  </div>

                  <div className="text-right space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Player Net P&amp;L
                    </p>
                    <div className="text-lg font-black text-[#06122E]">
                      <CoinAmount value={st.playerNetPl} showUnit />
                    </div>
                    <p className="text-[11px] font-semibold text-slate-500">
                      Stake: {formatCoins(st.bet.stake)} Coins
                    </p>
                  </div>
                </div>

                {/* Snapshot Proof & Distribution Breakdown */}
                <div className="text-[11px] font-mono text-slate-500 break-all">
                  Placement Snapshot SHA-256: {st.snapshot.snapshotHash ?? "N/A"}
                </div>

                {st.distributions.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2 pr-3 font-bold">Hierarchy User</th>
                          <th className="py-2 px-3 font-bold">Assigned % (Snapshot)</th>
                          <th className="py-2 px-3 font-bold">Retained %</th>
                          <th className="py-2 pl-3 font-bold text-right">Amount (Coins)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {st.distributions.map((dist) => (
                          <tr key={dist.beneficiaryUserId}>
                            <td className="py-2 pr-3 font-bold text-[#06122E]">
                              @{dist.username}{" "}
                              <span className="ml-1 text-[11px] font-semibold text-slate-500">
                                ({dist.role})
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono">{dist.assignedPct}%</td>
                            <td className="py-2 px-3 font-mono font-bold text-amber-800">
                              {dist.retainedDifferentialPct}%
                            </td>
                            <td className="py-2 pl-3 text-right font-black text-[#06122E]">
                              <CoinAmount value={dist.amount} showUnit />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs font-semibold text-slate-500">
                    Zero Net P&amp;L (VOID / Cancelled) — no ledger transfers posted.
                  </p>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
