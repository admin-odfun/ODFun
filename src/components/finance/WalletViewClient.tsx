"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Filter,
  PlusCircle,
  RefreshCw,
  ScrollText,
  Wallet,
} from "lucide-react";
import type { WalletSummary } from "@/server/finance/wallet.service";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { CoinAmount, CoinIcon } from "@/components/brand/CoinIcon";
import { CricketBallSvg, CricketWicketsSvg } from "@/components/brand/CricketElements";
import { PlayerBetWorkbench } from "./PlayerBetWorkbench";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import {
  formatCoins,
  formatCoinsWithUnit,
  formatTimestampIST,
  getCategoryLabel,
} from "./format-helpers";

interface WalletTxItem {
  id: string;
  financialTransactionId: string | null;
  transactionRef: string | null;
  transactionStatus: string;
  description: string | null;
  direction: "DEBIT" | "CREDIT";
  category: string;
  bucket: string;
  amount: string;
  balanceAfter: string;
  counterparty: {
    id: string;
    username: string;
    fullName: string;
    role: string;
  } | null;
  createdAt: string;
}

interface DirectChildAccount {
  id: string;
  username: string;
  fullName: string;
  role: string;
  status: string;
  availableBalance: string;
}

interface CoinSupplyHistoryItem {
  transactionId: string;
  transactionRef: string;
  category: string;
  status: string;
  amount: string;
  description: string | null;
  createdBy: { id: string; username: string; fullName: string; role: string } | null;
  reversedByTransaction: { id: string; transactionRef: string } | null;
  createdAt: string;
}

interface InitialSupplyData {
  items: CoinSupplyHistoryItem[];
  totalActiveSupplied: string;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export function WalletViewClient({
  initialWallet,
  initialTransactions,
  initialPagination,
  directChildren,
  initialSupplyData = null,
  actorUserId,
  actorRole,
  locale,
}: {
  initialWallet: WalletSummary;
  initialTransactions: WalletTxItem[];
  initialPagination: { page: number; limit: number; total: number; totalPages: number };
  directChildren: DirectChildAccount[];
  initialSupplyData?: InitialSupplyData | null;
  actorUserId: string;
  actorRole: string;
  locale: "hi-en" | "en";
}) {
  const [selectedUserId, setSelectedUserId] = useState<string>(actorUserId);
  const [wallet, setWallet] = useState<WalletSummary>(initialWallet);
  const [transactions, setTransactions] = useState<WalletTxItem[]>(initialTransactions);
  const [pagination, setPagination] = useState(initialPagination);
  const [direction, setDirection] = useState<string>("");
  const [category, setCategory] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Master Admin Manual Coin Supply UI state (never active for other roles)
  const isMasterAdmin = actorRole === "MASTER_ADMIN";
  const [supplyData, setSupplyData] = useState<InitialSupplyData | null>(initialSupplyData);
  const [supplyOpen, setSupplyOpen] = useState(false);
  const [supplyStep, setSupplyStep] = useState<"FORM" | "CONFIRM">("FORM");
  const [supplyAmount, setSupplyAmount] = useState("");
  const [supplyReason, setSupplyReason] = useState("");
  const [supplyKey, setSupplyKey] = useState("");
  const [supplySubmitting, setSupplySubmitting] = useState(false);
  const [supplyError, setSupplyError] = useState<string | null>(null);
  const [supplyReceipt, setSupplyReceipt] = useState<{
    transactionId: string;
    transactionRef: string;
    amount: string;
  } | null>(null);

  const isHi = locale !== "en";

  const supplyPreview = useMemo(() => {
    const clean = supplyAmount.trim();
    if (!clean || !/^\d+(?:\.\d{1,4})?$/.test(clean)) {
      return { valid: false, parsed: null, balanceAfter: null };
    }
    const amt = new Decimal(clean);
    if (amt.lte(0)) {
      return { valid: false, parsed: null, balanceAfter: null };
    }
    const current = new Decimal(initialWallet.availableBalance);
    return {
      valid: true,
      parsed: amt,
      balanceAfter: (selectedUserId === actorUserId
        ? new Decimal(wallet.availableBalance)
        : current
      )
        .plus(amt)
        .toFixed(4),
    };
  }, [supplyAmount, wallet.availableBalance, initialWallet.availableBalance, selectedUserId, actorUserId]);

  async function fetchWalletData(
    nextUserId: string,
    page = 1,
    overrides?: { direction?: string; category?: string; fromDate?: string; toDate?: string }
  ) {
    setLoading(true);
    setError(null);
    const dir = overrides?.direction ?? direction;
    const cat = overrides?.category ?? category;
    const from = overrides?.fromDate ?? fromDate;
    const to = overrides?.toDate ?? toDate;

    try {
      const walletUrl =
        nextUserId === actorUserId ? "/api/v1/wallet" : `/api/v1/wallet/${nextUserId}`;
      const qs = new URLSearchParams({ page: String(page), limit: "20" });
      if (nextUserId !== actorUserId) qs.set("userId", nextUserId);
      if (dir) qs.set("direction", dir);
      if (cat) qs.set("category", cat);
      if (from) qs.set("from", new Date(from).toISOString());
      if (to) qs.set("to", new Date(`${to}T23:59:59.999Z`).toISOString());

      const [walletRes, txRes] = await Promise.all([
        fetch(walletUrl, { cache: "no-store" }),
        fetch(`/api/v1/wallet/transactions?${qs.toString()}`, { cache: "no-store" }),
      ]);

      const walletJson = await walletRes.json();
      const txJson = await txRes.json();

      if (!walletRes.ok) {
        throw new Error(
          walletJson?.error?.messageHiEn ?? walletJson?.error?.message ?? "वॉलेट लोड करने में त्रुटि हुई"
        );
      }
      if (!txRes.ok) {
        throw new Error(
          txJson?.error?.messageHiEn ?? txJson?.error?.message ?? "ट्रांजैक्शन लोड करने में त्रुटि हुई"
        );
      }

      setWallet(walletJson.wallet);
      setTransactions(txJson.transactions);
      setPagination(txJson.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "वॉलेट डेटा लोड करने में त्रुटि हुई");
    } finally {
      setLoading(false);
    }
  }

  async function refreshSupplyHistory(page = 1) {
    if (!isMasterAdmin) return;
    const res = await fetch(`/api/v1/coins/supply?page=${page}&limit=15`, {
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as InitialSupplyData;
      setSupplyData(json);
    }
  }

  function handleOpenAddCoins() {
    setSupplyError(null);
    setSupplyAmount("");
    setSupplyReason("");
    setSupplyStep("FORM");
    setSupplyKey(crypto.randomUUID());
    setSupplyOpen(true);
  }

  function handleReviewSupply(e: React.FormEvent) {
    e.preventDefault();
    setSupplyError(null);
    if (!supplyPreview.valid || !supplyPreview.parsed) {
      setSupplyError(
        isHi
          ? "कृपया 0 से अधिक मान्य राशि दर्ज करें (अधिकतम 4 दशमलव)।"
          : "Enter a valid positive coin amount (up to 4 decimals)."
      );
      return;
    }
    setSupplyKey(crypto.randomUUID());
    setSupplyStep("CONFIRM");
  }

  async function handleConfirmSupply() {
    if (!supplyPreview.parsed) return;
    setSupplySubmitting(true);
    setSupplyError(null);
    try {
      const res = await fetch("/api/v1/coins/supply", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": supplyKey,
        },
        body: JSON.stringify({
          amount: supplyPreview.parsed.toFixed(4),
          reason: supplyReason.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(
          json?.error?.messageHiEn ?? json?.error?.message ?? "कॉइन्स जोड़ने में त्रुटि हुई"
        );
      }

      setSupplyOpen(false);
      setSupplyReceipt({
        transactionId: json.supply.transactionId,
        transactionRef: json.supply.transactionRef,
        amount: json.supply.amount,
      });
      setSelectedUserId(actorUserId);
      await Promise.all([
        fetchWalletData(actorUserId, 1),
        refreshSupplyHistory(1),
      ]);
    } catch (err) {
      setSupplyStep("FORM");
      setSupplyError(err instanceof Error ? err.message : "कॉइन्स जोड़ने में त्रुटि हुई");
    } finally {
      setSupplySubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Wallet Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
              <CricketBallSvg className="h-4 w-4" />
              <span>OD Fun Coin Wallet • Coins Only Display</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
              {isHi ? "वॉलेट और कॉइन बैलेंस / Coin Wallet" : "Coin Wallet & Balance"}
            </h1>
            <p className="mt-1 text-sm text-slate-200">
              @{wallet.user.username} ({wallet.user.role}) • Bucket:{" "}
              <span className="font-bold text-amber-300">{wallet.bucket}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Badge variant={wallet.isBalanced ? "success" : "danger"}>
              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
              {wallet.isBalanced
                ? isHi
                  ? "Ledger Balanced / संतुलित"
                  : "Ledger Balanced"
                : "Discrepancy Alert"}
            </Badge>
            {isMasterAdmin && (
              <Button
                type="button"
                variant="default"
                data-testid="open-add-coins-btn"
                onClick={handleOpenAddCoins}
                className="bg-emerald-600 text-white hover:bg-emerald-700"
              >
                <PlusCircle className="h-4 w-4" />
                कॉइन्स जोड़ें
              </Button>
            )}
            {actorRole !== "PLAYER" && (
              <Link
                href="/coins"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-4 text-sm font-extrabold text-[#06122E] hover:brightness-95"
              >
                <Coins className="h-4 w-4" />
                कॉइन्स भेजें
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Authorized Direct Child Switcher */}
      {directChildren.length > 0 && (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-md">
              <Label htmlFor="wallet-user-select">खाता चुनें (स्वयं या सीधा अधीनस्थ)</Label>
              <select
                id="wallet-user-select"
                value={selectedUserId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedUserId(nextId);
                  void fetchWalletData(nextId, 1);
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <option value={actorUserId}>
                  मेरा खाता (@{initialWallet.user.username}) —{" "}
                  {formatCoinsWithUnit(initialWallet.availableBalance)}
                </option>
                {directChildren.map((child) => (
                  <option key={child.id} value={child.id}>
                    @{child.username} ({child.role}) —{" "}
                    {formatCoinsWithUnit(child.availableBalance)}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void fetchWalletData(selectedUserId, pagination.page)}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              ताज़ा करें
            </Button>
          </CardContent>
        </Card>
      )}

      {supplyReceipt && isMasterAdmin && (
        <div
          data-testid="coin-supply-success"
          className="flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
            <span className="flex flex-wrap items-center gap-1">
              वॉलेट में कॉइन्स जोड़े गए:{" "}
              <CoinAmount value={supplyReceipt.amount} showUnit /> • संदर्भ:{" "}
              <span className="font-mono font-bold">{supplyReceipt.transactionRef}</span>
            </span>
          </div>
          <Link
            href={`/transactions/${supplyReceipt.transactionId}`}
            className="font-bold text-emerald-800 underline"
          >
            विवरण देखें →
          </Link>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
        >
          {error}
        </div>
      )}

      {/* Player Game Wallet Ready Banner */}
      {wallet.user.role === "PLAYER" && (
        <div
          data-testid="player-wallet-gameplay-ready"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50/90 px-4 py-3 text-xs font-semibold text-[#06122E]"
        >
          <span className="flex items-center gap-2">
            <CoinIcon className="h-5 w-5" />
            <span>
              खिलाड़ी गेम वॉलेट: उपलब्ध कॉइन्स व लॉक एक्सपोज़र अलग-अलग दिखाई देते हैं — सेशन एवं बेट-दर-बेट खेल के लिए तैयार।
            </span>
          </span>
        </div>
      )}

      {/* Wallet KPI Cards Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="col-span-2 border-t-4 border-t-amber-500 sm:col-span-1">
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center justify-between text-xs font-bold text-slate-600">
              <span>उपलब्ध कॉइन्स</span>
              <Wallet className="h-4 w-4 text-amber-600" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-available-balance"
              className="text-xl font-black tabular-nums text-[#06122E] sm:text-2xl"
            >
              <CoinAmount value={wallet.availableBalance} showUnit iconClassName="h-5 w-5" />
            </p>
            {wallet.user.role === "PLAYER" && (
              <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                लॉक एक्सपोज़र: <CoinAmount value={wallet.exposureLocked} iconClassName="h-3.5 w-3.5" />
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-[#0D47A1]">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              {wallet.user.role === "MASTER_ADMIN"
                ? "सप्लाई एवं ओपनिंग"
                : wallet.user.role === "PLAYER"
                  ? "लॉक एक्सपोज़र"
                  : "ओपनिंग कॉइन्स"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-opening-balance"
              className="text-lg font-extrabold tabular-nums text-[#06122E]"
            >
              <CoinAmount
                value={
                  wallet.user.role === "MASTER_ADMIN"
                    ? new Decimal(wallet.openingBalance)
                        .plus(new Decimal(wallet.coinsSupplied ?? "0"))
                        .toFixed(4)
                    : wallet.user.role === "PLAYER"
                      ? wallet.exposureLocked
                      : wallet.openingBalance
                }
              />
            </p>
            {wallet.user.role === "MASTER_ADMIN" && (
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 tabular-nums">
                मैनुअल सप्लाई: <CoinAmount value={wallet.coinsSupplied ?? "0"} iconClassName="h-3.5 w-3.5" />
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">प्राप्त कॉइन्स</CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-coins-received"
              className="text-lg font-extrabold tabular-nums text-emerald-700"
            >
              <CoinAmount value={wallet.coinsReceived} />
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-orange-500">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              {wallet.user.role === "PLAYER" ? "उपयोग कॉइन्स" : "भेजे गए कॉइन्स"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid={
                wallet.user.role === "PLAYER" ? "wallet-coins-used" : "wallet-coins-allocated"
              }
              className="text-lg font-extrabold tabular-nums text-orange-700"
            >
              <CoinAmount
                value={
                  wallet.user.role === "PLAYER" ? wallet.coinsUsed ?? "0" : wallet.coinsAllocated
                }
              />
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-500">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">कुल जमा कॉइन्स</CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-credit-total"
              className="text-lg font-extrabold tabular-nums text-emerald-700"
            >
              <CoinAmount value={wallet.creditTotal} />
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-red-500">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">कुल नामे कॉइन्स</CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-debit-total"
              className="text-lg font-extrabold tabular-nums text-red-700"
            >
              <CoinAmount value={wallet.debitTotal} />
            </p>
          </CardContent>
        </Card>
      </div>

      {/* PLAYER Active Markets & Bet Placement Workbench */}
      {actorRole === "PLAYER" && selectedUserId === actorUserId && (
        <PlayerBetWorkbench
          locale={locale}
          onBetPlaced={async () => {
            await fetchWalletData(selectedUserId, 1);
          }}
        />
      )}

      {/* Filters + History */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ScrollText className="h-5 w-5 text-[#0D47A1]" />
              वॉलेट लेन-देन इतिहास
            </CardTitle>
            <CardDescription>
              दोहरी प्रविष्टि खाता बही में दर्ज सभी अपरिवर्तनीय जमा और नामे लेन-देन
            </CardDescription>
          </div>
          <CricketWicketsSvg className="hidden h-8 w-8 sm:block" />
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Touch-Friendly Filter Bar */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <Label htmlFor="filter-direction">दिशा</Label>
              <select
                id="filter-direction"
                value={direction}
                onChange={(e) => {
                  const val = e.target.value;
                  setDirection(val);
                  void fetchWalletData(selectedUserId, 1, { direction: val });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">सभी</option>
                <option value="CREDIT">जमा (Credit)</option>
                <option value="DEBIT">नामे (Debit)</option>
              </select>
            </div>

            <div>
              <Label htmlFor="filter-category">श्रेणी</Label>
              <select
                id="filter-category"
                value={category}
                onChange={(e) => {
                  const val = e.target.value;
                  setCategory(val);
                  void fetchWalletData(selectedUserId, 1, { category: val });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">सभी श्रेणियाँ</option>
                <option value="OPENING_BALANCE">ओपनिंग बैलेंस</option>
                <option value="COIN_SUPPLY">कॉइन सप्लाई</option>
                <option value="COIN_ALLOCATION">कॉइन आवंटन</option>
                <option value="COIN_RECLAIM">कॉइन वापसी</option>
                <option value="BET_PLACEMENT">बेट प्लेसमेंट</option>
                <option value="BET_SETTLEMENT">बेट सेटलमेंट</option>
                <option value="REVERSAL">रिवर्सल</option>
              </select>
            </div>

            <div>
              <Label htmlFor="filter-from">प्रारंभ तिथि</Label>
              <Input
                id="filter-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="filter-to">अंतिम तिथि</Label>
              <Input
                id="filter-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>

            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="default"
                className="flex-1"
                onClick={() => void fetchWalletData(selectedUserId, 1)}
              >
                <Filter className="h-4 w-4" />
                {isHi ? "फ़िल्टर" : "Apply"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDirection("");
                  setCategory("");
                  setFromDate("");
                  setToDate("");
                  void fetchWalletData(selectedUserId, 1, {
                    direction: "",
                    category: "",
                    fromDate: "",
                    toDate: "",
                  });
                }}
              >
                Reset
              </Button>
            </div>
          </div>

          {loading ? (
            <BrandLoader compact label={isHi ? "वॉलेट लोड हो रहा है..." : "Loading wallet..."} />
          ) : transactions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center">
              <p className="font-bold text-[#06122E]">
                {isHi ? "कोई ट्रांजैक्शन नहीं मिला" : "No wallet transactions found"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {isHi
                  ? "कॉइन एलोकेशन या फ़िल्टर बदलने के बाद यहाँ एंट्री दिखेंगी।"
                  : "Adjust filters or perform a coin transfer to see entries here."}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {transactions.map((item) => {
                  const isCredit = item.direction === "CREDIT";
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={isCredit ? "success" : "danger"}>
                              {isCredit ? (
                                <ArrowDownLeft className="mr-1 h-3 w-3" />
                              ) : (
                                <ArrowUpRight className="mr-1 h-3 w-3" />
                              )}
                              {isCredit
                                ? isHi
                                  ? "जमा / CREDIT"
                                  : "CREDIT"
                                : isHi
                                  ? "नामे / DEBIT"
                                  : "DEBIT"}
                            </Badge>
                            {item.transactionStatus === "REVERSED" && (
                              <Badge variant="warning">REVERSED</Badge>
                            )}
                          </div>
                          <p className="mt-1.5 text-sm font-bold text-[#06122E]">
                            {getCategoryLabel(item.category, locale)}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {item.counterparty
                              ? `Counterparty: @${item.counterparty.username} (${item.counterparty.role})`
                              : item.description ?? item.transactionRef}
                          </p>
                        </div>

                        <div className="shrink-0 text-right">
                          <p
                            className={`text-base font-black tabular-nums ${
                              isCredit ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            <CoinAmount
                              value={item.amount}
                              sign={isCredit ? "plus" : "minus"}
                            />
                          </p>
                          <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] font-semibold tabular-nums text-slate-500">
                            Bal: <CoinAmount value={item.balanceAfter} iconClassName="h-3 w-3" />
                          </p>
                        </div>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-xs text-slate-500">
                        <span>{formatTimestampIST(item.createdAt)}</span>
                        {item.financialTransactionId && (
                          <Link
                            href={`/transactions/${item.financialTransactionId}`}
                            className="font-bold text-[#0D47A1] hover:underline"
                          >
                            {item.transactionRef ?? "Details"} →
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <tr>
                      <th className="px-3 py-3 font-bold">संदर्भ / तिथि</th>
                      <th className="px-3 py-3 font-bold">श्रेणी</th>
                      <th className="px-3 py-3 font-bold">विपरीत पक्ष / विवरण</th>
                      <th className="px-3 py-3 font-bold">प्रकार</th>
                      <th className="px-3 py-3 text-right font-bold">राशि</th>
                      <th className="px-3 py-3 text-right font-bold">लेन-देन के बाद शेष</th>
                      <th className="px-3 py-3 text-right font-bold">कार्रवाई</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {transactions.map((item) => {
                      const isCredit = item.direction === "CREDIT";
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-3">
                            <p className="font-mono text-xs font-bold text-[#06122E]">
                              {item.transactionRef ?? `#${item.id}`}
                            </p>
                            <p className="text-xs text-slate-500">
                              {formatTimestampIST(item.createdAt)}
                            </p>
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-col gap-1">
                              <span className="font-semibold text-[#06122E]">
                                {getCategoryLabel(item.category, locale)}
                              </span>
                              {item.transactionStatus === "REVERSED" && (
                                <Badge variant="warning" className="w-fit">
                                  REVERSED
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600">
                            {item.counterparty ? (
                              <span className="font-semibold text-[#06122E]">
                                @{item.counterparty.username} ({item.counterparty.role})
                              </span>
                            ) : (
                              <span>SYSTEM_TREASURY</span>
                            )}
                            {item.description && (
                              <p className="max-w-xs truncate text-slate-500">{item.description}</p>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <Badge variant={isCredit ? "success" : "danger"}>
                              {isCredit ? "जमा" : "नामे"}
                            </Badge>
                          </td>
                          <td
                            className={`px-3 py-3 text-right font-black tabular-nums ${
                              isCredit ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            <CoinAmount
                              value={item.amount}
                              sign={isCredit ? "plus" : "minus"}
                            />
                          </td>
                          <td className="px-3 py-3 text-right font-bold tabular-nums text-[#06122E]">
                            <CoinAmount value={item.balanceAfter} />
                          </td>
                          <td className="px-3 py-3 text-right">
                            {item.financialTransactionId && (
                              <Link
                                href={`/transactions/${item.financialTransactionId}`}
                                className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-200 px-2.5 text-xs font-bold text-[#0D47A1] hover:bg-indigo-50"
                              >
                                View
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} entries)
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pagination.page <= 1 || loading}
                    onClick={() => void fetchWalletData(selectedUserId, pagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pagination.page >= pagination.totalPages || loading}
                    onClick={() => void fetchWalletData(selectedUserId, pagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Master Admin Exclusive Coin Supply History */}
      {isMasterAdmin && supplyData && (
        <Card data-testid="coin-supply-history-card">
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>
                {isHi ? "कॉइन सप्लाई इतिहास / Coin Supply History" : "Master Admin Coin Supply History"}
              </CardTitle>
              <CardDescription className="flex items-center gap-1">
                सक्रिय शुद्ध आपूर्ति: <CoinAmount value={supplyData.totalActiveSupplied} showUnit iconClassName="h-3.5 w-3.5" />
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshSupplyHistory(1)}
            >
              <RefreshCw className="h-4 w-4" />
              ताज़ा करें
            </Button>
          </CardHeader>
          <CardContent>
            {supplyData.items.length === 0 ? (
              <p className="text-sm text-slate-500">
                {isHi
                  ? "अभी तक कोई मैनुअल कॉइन सप्लाई दर्ज नहीं हुई है।"
                  : "No manual Coin Supply additions recorded yet."}
              </p>
            ) : (
              <div className="space-y-2.5">
                {supplyData.items.map((item) => (
                  <div
                    key={item.transactionId}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="success">COIN_SUPPLY</Badge>
                        {item.status === "REVERSED" && <Badge variant="warning">REVERSED</Badge>}
                        <span className="font-mono text-xs font-bold text-[#06122E]">
                          {item.transactionRef}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {item.description ?? "Manual Coin Supply"} • Actor:{" "}
                        <span className="font-semibold">
                          @{item.createdBy?.username ?? "masteradmin"}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatTimestampIST(item.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                      <p className="text-base font-black tabular-nums text-emerald-700">
                        <CoinAmount value={item.amount} sign="plus" showUnit />
                      </p>
                      <Link
                        href={`/transactions/${item.transactionId}`}
                        className="text-xs font-bold text-[#0D47A1] hover:underline"
                      >
                        Details →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Master Admin Add Coins Modal */}
      {isMasterAdmin && supplyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-coins-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h2
              id="add-coins-modal-title"
              className="flex items-center gap-2 text-lg font-black text-[#06122E]"
            >
              {supplyStep === "CONFIRM" ? (
                <AlertTriangle className="h-5 w-5 text-amber-600" />
              ) : (
                <PlusCircle className="h-5 w-5 text-emerald-600" />
              )}
              {supplyStep === "CONFIRM"
                ? "कॉइन सप्लाई की पुष्टि करें"
                : "वॉलेट में कॉइन्स जोड़ें"}
            </h2>

            {supplyError && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {supplyError}
              </div>
            )}

            {supplyStep === "FORM" ? (
              <form onSubmit={handleReviewSupply} className="mt-4 space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div className="flex justify-between font-bold text-slate-600">
                    <span>वर्तमान उपलब्ध कॉइन्स</span>
                    <CoinAmount value={initialWallet.availableBalance} showUnit className="text-[#06122E]" />
                  </div>
                </div>

                <div>
                  <Label htmlFor="supply-amount-input">राशि (Coins)</Label>
                  <Input
                    id="supply-amount-input"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="उदा. 50000"
                    value={supplyAmount}
                    onChange={(e) => setSupplyAmount(e.target.value)}
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {["10000", "50000", "100000", "500000"].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSupplyAmount(preset)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-[#06122E] hover:bg-amber-100"
                      >
                        <CoinIcon className="h-3.5 w-3.5" />+{formatCoins(preset, 0)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <Label htmlFor="supply-reason-input">कारण / नोट (वैकल्पिक)</Label>
                  <Input
                    id="supply-reason-input"
                    type="text"
                    maxLength={500}
                    placeholder="उदा. टूर्नामेंट लिक्विडिटी टॉप-अप"
                    value={supplyReason}
                    onChange={(e) => setSupplyReason(e.target.value)}
                  />
                </div>

                {supplyPreview.valid && supplyPreview.balanceAfter && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-bold">
                    <div className="flex justify-between text-emerald-900">
                      <span>New Available Coins Preview</span>
                      <CoinAmount value={supplyPreview.balanceAfter} showUnit />
                    </div>
                  </div>
                )}

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button type="button" variant="outline" onClick={() => setSupplyOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="gold" data-testid="review-supply-btn">
                    Review Balance Impact
                  </Button>
                </div>
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Target Account</span>
                    <span className="font-bold text-[#06122E]">@{initialWallet.user.username}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Coins to Add</span>
                    <CoinAmount
                      value={supplyPreview.parsed?.toFixed(4) ?? "0"}
                      sign="plus"
                      showUnit
                      className="font-black text-emerald-700"
                    />
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2">
                    <span className="font-bold text-slate-700">Coins After</span>
                    <CoinAmount
                      value={supplyPreview.balanceAfter ?? "0"}
                      showUnit
                      className="font-black text-[#0D47A1]"
                    />
                  </div>
                  {supplyReason.trim() && (
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500">Note</span>
                      <span className="max-w-[200px] truncate text-slate-800">
                        {supplyReason.trim()}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSupplyStep("FORM")}
                    disabled={supplySubmitting}
                  >
                    Back
                  </Button>
                  <Button
                    type="button"
                    variant="gold"
                    data-testid="confirm-add-coins-btn"
                    onClick={() => void handleConfirmSupply()}
                    disabled={supplySubmitting}
                  >
                    {supplySubmitting ? "Saving..." : "Confirm & Add Coins"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
