"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { BetSide, BetStatus, MarketStatus, MarketType } from "@prisma/client";
import { AlertTriangle, CheckCircle2, Coins, RefreshCw, Trophy } from "lucide-react";
import { CoinAmount } from "@/components/brand/CoinIcon";
import { formatCoins, formatTimestampIST } from "@/components/finance/format-helpers";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

interface OpenMarket {
  id: string;
  sportOrCategory: string;
  eventName: string;
  marketType: MarketType;
  status: MarketStatus;
  openBetsCount: number;
}

interface PlayerBetRow {
  id: string;
  betRef: string;
  selection: string;
  side: BetSide;
  oddsOrRun: string;
  stake: string;
  liability: string;
  potentialProfit: string;
  status: BetStatus;
  playerNetPl: string;
  placedAt: string;
  settledAt: string | null;
  market: { id: string; eventName: string; marketType: MarketType; status: MarketStatus };
}

export function PlayerBetWorkbench({
  locale,
  onBetPlaced,
}: {
  locale: AppLocale;
  onBetPlaced: () => Promise<void>;
}) {
  const isHi = locale !== "en";
  const [markets, setMarkets] = useState<OpenMarket[]>([]);
  const [bets, setBets] = useState<PlayerBetRow[]>([]);
  const [marketId, setMarketId] = useState("");
  const [selection, setSelection] = useState("India");
  const [side, setSide] = useState<BetSide>("BACK");
  const [oddsOrRun, setOddsOrRun] = useState("2.00");
  const [stake, setStake] = useState("1000");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadMarketsAndBets = useCallback(async () => {
    try {
      const [mRes, bRes] = await Promise.all([
        fetch("/api/v1/markets", { cache: "no-store" }),
        fetch("/api/v1/bets", { cache: "no-store" }),
      ]);
      if (mRes.ok) {
        const mj = (await mRes.json()) as { markets: OpenMarket[] };
        setMarkets(mj.markets);
        const firstOpen = mj.markets.find((m) => m.status === "OPEN");
        if (firstOpen && !marketId) {
          setMarketId(firstOpen.id);
        }
      }
      if (bRes.ok) {
        const bj = (await bRes.json()) as { bets: PlayerBetRow[] };
        setBets(bj.bets);
      }
    } catch {
      // Non-fatal initial load
    }
  }, [marketId]);

  useEffect(() => {
    void loadMarketsAndBets();
  }, [loadMarketsAndBets]);

  async function handlePlaceBet(e: React.FormEvent) {
    e.preventDefault();
    if (!marketId) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/bets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          marketId,
          selection: selection.trim(),
          side,
          oddsOrRun: oddsOrRun.trim(),
          stake: stake.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to place bet");
      }
      setSuccess(
        isHi
          ? `बेट ${json.bet.betRef} लग गई (${formatCoins(json.bet.stake)} Coins लॉक)।`
          : `Bet ${json.bet.betRef} placed (${formatCoins(json.bet.stake)} Coins locked).`
      );
      await Promise.all([loadMarketsAndBets(), onBetPlaced()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to place bet");
    } finally {
      setSubmitting(false);
    }
  }

  const openMarkets = markets.filter((m) => m.status === "OPEN");

  return (
    <Card className="border-amber-200 bg-amber-50/20">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-600" />
            {isHi ? "सक्रिय मार्केट व बेट प्लेसमेंट / Active Markets" : "Active Markets & Bet Slip"}
          </CardTitle>
          <CardDescription>
            {isHi
              ? "कॉइन्स स्टेक लॉक होते ही आपका पदानुक्रम P&L स्नैपशॉट लॉक हो जाता है।"
              : "Placing a bet locks Coin exposure and snapshots your upline P&L entitlement chain."}
          </CardDescription>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadMarketsAndBets()}>
          <RefreshCw className="h-4 w-4 mr-1" />
          Refresh
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {success && (
          <div
            data-testid="bet-place-success"
            className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}
        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-900">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handlePlaceBet} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="sm:col-span-2 lg:col-span-2">
            <Label htmlFor="bet-market">Open Market</Label>
            <select
              id="bet-market"
              data-testid="bet-market-select"
              value={marketId}
              onChange={(e) => setMarketId(e.target.value)}
              className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E]"
              required
            >
              <option value="">-- Select Open Market ({openMarkets.length}) --</option>
              {openMarkets.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.eventName} ({m.marketType})
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor="bet-selection">Selection</Label>
            <Input
              id="bet-selection"
              data-testid="bet-selection-input"
              value={selection}
              onChange={(e) => setSelection(e.target.value)}
              required
            />
          </div>

          <div>
            <Label htmlFor="bet-side">Side &amp; Odds</Label>
            <div className="flex gap-2">
              <select
                id="bet-side"
                data-testid="bet-side-select"
                value={side}
                onChange={(e) => setSide(e.target.value as BetSide)}
                className="flex min-h-[44px] rounded-xl border border-slate-300 bg-white px-2 text-xs font-bold text-[#06122E]"
              >
                <option value="BACK">BACK</option>
                <option value="LAY">LAY</option>
                <option value="YES">YES</option>
                <option value="NO">NO</option>
              </select>
              <Input
                data-testid="bet-odds-input"
                type="number"
                step="0.01"
                min="1.01"
                value={oddsOrRun}
                onChange={(e) => setOddsOrRun(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <Label htmlFor="bet-stake">Stake (Coins)</Label>
            <div className="flex gap-2">
              <Input
                id="bet-stake"
                data-testid="bet-stake-input"
                type="number"
                step="0.01"
                min="1"
                value={stake}
                onChange={(e) => setStake(e.target.value)}
                required
              />
              <Button type="submit" variant="gold" disabled={submitting || !marketId} data-testid="place-bet-btn">
                <Coins className="h-4 w-4 mr-1" />
                {submitting ? "..." : "Bet"}
              </Button>
            </div>
          </div>
        </form>

        {bets.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-black uppercase tracking-wider text-slate-500">
              Your Recent Bets ({bets.length})
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {bets.slice(0, 6).map((b) => (
                <div
                  key={b.id}
                  data-testid={`player-bet-card-${b.betRef}`}
                  className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#06122E]">{b.betRef}</span>
                    <Badge
                      variant={
                        b.status === "WON"
                          ? "success"
                          : b.status === "LOST"
                            ? "danger"
                            : b.status === "OPEN"
                              ? "default"
                              : "warning"
                      }
                    >
                      {b.status}
                    </Badge>
                  </div>
                  <p className="font-bold text-[#06122E]">
                    {b.market.eventName} · {b.selection} ({b.side} @ {b.oddsOrRun})
                  </p>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Stake: {formatCoins(b.stake)} Coins</span>
                    {b.settledAt ? (
                      <span className="font-bold text-[#06122E]">
                        Net P&amp;L: <CoinAmount value={b.playerNetPl} showUnit />
                      </span>
                    ) : (
                      <span>{formatTimestampIST(b.placedAt)}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
