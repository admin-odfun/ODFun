"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Filter,
  RefreshCw,
  ScrollText,
  Wallet,
} from "lucide-react";
import type { WalletSummary } from "@/server/finance/wallet.service";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { CricketBallSvg, CricketWicketsSvg } from "@/components/brand/CricketElements";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import {
  formatIndianCurrencyString,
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

export function WalletViewClient({
  initialWallet,
  initialTransactions,
  initialPagination,
  directChildren,
  actorUserId,
  actorRole,
  locale,
}: {
  initialWallet: WalletSummary;
  initialTransactions: WalletTxItem[];
  initialPagination: { page: number; limit: number; total: number; totalPages: number };
  directChildren: DirectChildAccount[];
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

  const isHi = locale !== "en";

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
          walletJson?.error?.messageHiEn ?? walletJson?.error?.message ?? "Failed to load wallet"
        );
      }
      if (!txRes.ok) {
        throw new Error(
          txJson?.error?.messageHiEn ?? txJson?.error?.message ?? "Failed to load transactions"
        );
      }

      setWallet(walletJson.wallet);
      setTransactions(txJson.transactions);
      setPagination(txJson.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load wallet data");
    } finally {
      setLoading(false);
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
              <span>{wallet.coinParity} • INR (₹)</span>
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
            {actorRole !== "CLIENT" && (
              <Link
                href="/coins"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-4 text-sm font-extrabold text-[#06122E] hover:brightness-95"
              >
                <Coins className="h-4 w-4" />
                {isHi ? "कॉइन्स भेजें / Allocate" : "Allocate Coins"}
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
              <Label htmlFor="wallet-user-select">
                {isHi
                  ? "खाता चुनें (अपना या Direct Child) / Select Account"
                  : "Inspect Account (Self or Direct Child)"}
              </Label>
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
                  My Account (@{initialWallet.user.username}) —{" "}
                  {formatIndianCurrencyString(initialWallet.availableBalance)}
                </option>
                {directChildren.map((child) => (
                  <option key={child.id} value={child.id}>
                    @{child.username} ({child.role}) —{" "}
                    {formatIndianCurrencyString(child.availableBalance)}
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
              {isHi ? "रिफ्रेश / Refresh" : "Refresh"}
            </Button>
          </CardContent>
        </Card>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
        >
          {error}
        </div>
      )}

      {/* Wallet KPI Cards Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="col-span-2 border-t-4 border-t-amber-500 sm:col-span-1">
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center justify-between text-xs font-bold text-slate-600">
              <span>{isHi ? "उपलब्ध बैलेंस / Available" : "Available Balance"}</span>
              <Wallet className="h-4 w-4 text-amber-600" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-available-balance"
              className="text-xl font-black tabular-nums text-[#06122E] sm:text-2xl"
            >
              {formatIndianCurrencyString(wallet.availableBalance)}
            </p>
            {wallet.user.role === "CLIENT" && (
              <p className="mt-1 text-xs text-slate-500">
                Exposure: {formatIndianCurrencyString(wallet.exposureLocked)}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-[#0D47A1]">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              {isHi ? "ओपनिंग / Opening" : "Opening Balance"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-opening-balance"
              className="text-lg font-extrabold tabular-nums text-[#06122E]"
            >
              {formatIndianCurrencyString(wallet.openingBalance)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              Received / प्राप्त (Coins)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-coins-received"
              className="text-lg font-extrabold tabular-nums text-emerald-700"
            >
              {formatIndianCurrencyString(wallet.coinsReceived)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-orange-500">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              Paid / भुगतान (Allocated)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-coins-allocated"
              className="text-lg font-extrabold tabular-nums text-orange-700"
            >
              {formatIndianCurrencyString(wallet.coinsAllocated)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-500">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              Credit / जमा
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-credit-total"
              className="text-lg font-extrabold tabular-nums text-emerald-700"
            >
              {formatIndianCurrencyString(wallet.creditTotal)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-red-500">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-600">
              Debit / नामे
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="wallet-debit-total"
              className="text-lg font-extrabold tabular-nums text-red-700"
            >
              {formatIndianCurrencyString(wallet.debitTotal)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters + History */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ScrollText className="h-5 w-5 text-[#0D47A1]" />
              {isHi ? "वॉलेट ट्रांजैक्शन इतिहास / Transaction History" : "Wallet Transaction History"}
            </CardTitle>
            <CardDescription>
              {isHi
                ? "हर जमा (Credit) और नामे (Debit) की पूरी अपरिवर्तनीय सूची"
                : "Immutable credit and debit movements backed by double-entry ledger lines"}
            </CardDescription>
          </div>
          <CricketWicketsSvg className="hidden h-8 w-8 sm:block" />
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Touch-Friendly Filter Bar */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <Label htmlFor="filter-direction">{isHi ? "दिशा / Type" : "Direction"}</Label>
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
                <option value="">{isHi ? "सभी / All" : "All"}</option>
                <option value="CREDIT">{isHi ? "Credit (जमा)" : "Credit"}</option>
                <option value="DEBIT">{isHi ? "Debit (नामे)" : "Debit"}</option>
              </select>
            </div>

            <div>
              <Label htmlFor="filter-category">{isHi ? "श्रेणी / Category" : "Category"}</Label>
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
                <option value="">{isHi ? "सभी / All" : "All Categories"}</option>
                <option value="OPENING_BALANCE">Opening Balance</option>
                <option value="COIN_ALLOCATION">Coin Allocation</option>
                <option value="COIN_RECLAIM">Coin Reclaim</option>
                <option value="REVERSAL">Reversal</option>
              </select>
            </div>

            <div>
              <Label htmlFor="filter-from">{isHi ? "से / From" : "From Date"}</Label>
              <Input
                id="filter-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="filter-to">{isHi ? "तक / To" : "To Date"}</Label>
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
                            {isCredit ? "+" : "-"}
                            {formatIndianCurrencyString(item.amount)}
                          </p>
                          <p className="text-[11px] font-semibold tabular-nums text-slate-500">
                            Bal: {formatIndianCurrencyString(item.balanceAfter)}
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
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-3 font-bold">Ref / Date</th>
                      <th className="px-3 py-3 font-bold">Category</th>
                      <th className="px-3 py-3 font-bold">Counterparty / Notes</th>
                      <th className="px-3 py-3 font-bold">Type</th>
                      <th className="px-3 py-3 text-right font-bold">Amount</th>
                      <th className="px-3 py-3 text-right font-bold">Balance After</th>
                      <th className="px-3 py-3 text-right font-bold">Action</th>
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
                              {isCredit ? "Credit / जमा" : "Debit / नामे"}
                            </Badge>
                          </td>
                          <td
                            className={`px-3 py-3 text-right font-black tabular-nums ${
                              isCredit ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            {isCredit ? "+" : "-"}
                            {formatIndianCurrencyString(item.amount)}
                          </td>
                          <td className="px-3 py-3 text-right font-bold tabular-nums text-[#06122E]">
                            {formatIndianCurrencyString(item.balanceAfter)}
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
    </div>
  );
}
