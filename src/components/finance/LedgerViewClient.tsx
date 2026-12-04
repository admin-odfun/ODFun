"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Filter,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { CoinAmount } from "@/components/brand/CoinIcon";
import { CricketBallSvg } from "@/components/brand/CricketElements";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import {
  formatTimestampIST,
  getCategoryLabel,
} from "./format-helpers";

interface LedgerEntryItem {
  id: string;
  entryGroupId: string;
  financialTransactionId: string | null;
  transactionRef: string | null;
  transactionStatus: string | null;
  description: string | null;
  accountScope: "USER" | "SYSTEM_TREASURY";
  accountUser: { id: string; username: string; fullName: string; role: string } | null;
  counterpartyUser: { id: string; username: string; fullName: string; role: string } | null;
  direction: "DEBIT" | "CREDIT";
  bucket: string;
  category: string;
  amount: string;
  bucketBalanceAfter: string;
  reversesEntryId: string | null;
  createdAt: string;
}

interface ReconciliationCheckSummary {
  runId: string | null;
  status: string;
  discrepanciesCount: number;
  summary: {
    checkedTransactions: number;
    checkedAccounts: number;
    treasuryNetIssued: string;
    totalUserHoldings: string;
  };
  runAt: string;
}

export function LedgerViewClient({
  initialEntries,
  initialPagination,
  initialReconciliation,
  actorRole,
  locale,
}: {
  initialEntries: LedgerEntryItem[];
  initialPagination: { page: number; limit: number; total: number; totalPages: number };
  initialReconciliation: ReconciliationCheckSummary | null;
  actorRole: string;
  locale: "hi-en" | "en";
}) {
  const [entries, setEntries] = useState<LedgerEntryItem[]>(initialEntries);
  const [pagination, setPagination] = useState(initialPagination);
  const [reconciliation, setReconciliation] = useState<ReconciliationCheckSummary | null>(
    initialReconciliation
  );

  const [direction, setDirection] = useState("");
  const [category, setCategory] = useState("");
  const [bucket, setBucket] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [loading, setLoading] = useState(false);
  const [runningRecon, setRunningRecon] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isHi = locale !== "en";

  async function fetchLedger(
    page = 1,
    overrides?: { direction?: string; category?: string; bucket?: string; fromDate?: string; toDate?: string }
  ) {
    setLoading(true);
    setError(null);
    const dir = overrides?.direction ?? direction;
    const cat = overrides?.category ?? category;
    const bkt = overrides?.bucket ?? bucket;
    const from = overrides?.fromDate ?? fromDate;
    const to = overrides?.toDate ?? toDate;

    try {
      const qs = new URLSearchParams({ page: String(page), limit: "25" });
      if (dir) qs.set("direction", dir);
      if (cat) qs.set("category", cat);
      if (bkt) qs.set("bucket", bkt);
      if (from) qs.set("from", new Date(from).toISOString());
      if (to) qs.set("to", new Date(`${to}T23:59:59.999Z`).toISOString());

      const res = await fetch(`/api/v1/ledger/entries?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to fetch ledger");
      }

      setEntries(json.entries);
      setPagination(json.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load ledger");
    } finally {
      setLoading(false);
    }
  }

  async function handleRunReconciliation() {
    setRunningRecon(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/reports/reconciliation", {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Reconciliation run failed");
      }
      setReconciliation(json.reconciliation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reconciliation run failed");
    } finally {
      setRunningRecon(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
              <CricketBallSvg className="h-4 w-4" />
              <span>Append-Only Double-Entry Ledger • DEBIT = CREDIT</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
              {isHi ? "अपरिवर्तनीय लेजर / Financial Ledger" : "Immutable Financial Ledger"}
            </h1>
            <p className="mt-1 text-sm text-slate-200">
              {actorRole === "MASTER_ADMIN"
                ? isHi
                  ? "सिस्टम-व्यापी एंट्री और रिकॉन्सिलिएशन निगरानी"
                  : "System-wide ledger visibility and reconciliation monitoring"
                : actorRole === "CLIENT"
                  ? isHi
                    ? "केवल आपके अपने वॉलेट की लेजर एंट्री"
                    : "Your personal wallet double-entry ledger entries"
                  : isHi
                    ? "आपके और आपके ब्रांच डाउनलाइन की लेजर एंट्री"
                    : "Scoped ledger entries for your account and authorized branch"}
            </p>
          </div>
          <Link
            href="/wallet"
            className="inline-flex min-h-[44px] items-center rounded-xl border border-white/25 bg-white/10 px-4 text-sm font-bold text-white hover:bg-white/20"
          >
            Wallet Summary →
          </Link>
        </div>
      </div>

      {/* Master Admin Reconciliation Strip */}
      {actorRole === "MASTER_ADMIN" && reconciliation && (
        <Card className="border-l-4 border-l-[#0D47A1]">
          <CardContent className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#0D47A1]" />
                <span className="font-extrabold text-[#06122E]">
                  {isHi ? "सिस्टम रिकॉन्सिलिएशन / Ledger Reconciliation" : "System Reconciliation Status"}
                </span>
                <Badge variant={reconciliation.status === "PASS" ? "success" : "danger"}>
                  {reconciliation.status === "PASS" ? (
                    <CheckCircle2 className="mr-1 h-3 w-3" />
                  ) : (
                    <ShieldAlert className="mr-1 h-3 w-3" />
                  )}
                  {reconciliation.status} ({reconciliation.discrepanciesCount} discrepancies)
                </Badge>
              </div>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                <span>
                  Txns: <strong>{reconciliation.summary.checkedTransactions}</strong> • Accounts:{" "}
                  <strong>{reconciliation.summary.checkedAccounts}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  • Treasury Issued:{" "}
                  <strong className="tabular-nums">
                    <CoinAmount value={reconciliation.summary.treasuryNetIssued} iconClassName="h-3.5 w-3.5" />
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  • User Holdings:{" "}
                  <strong className="tabular-nums">
                    <CoinAmount value={reconciliation.summary.totalUserHoldings} iconClassName="h-3.5 w-3.5" />
                  </strong>
                </span>
              </p>
            </div>

            <Button
              type="button"
              variant="gold"
              size="sm"
              data-testid="run-reconciliation-btn"
              onClick={() => void handleRunReconciliation()}
              disabled={runningRecon}
            >
              <RefreshCw className={`h-4 w-4 ${runningRecon ? "animate-spin" : ""}`} />
              {runningRecon
                ? "Running..."
                : isHi
                  ? "जांच सेव करें / Run Check"
                  : "Run & Save Check"}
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

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScrollText className="h-5 w-5 text-[#0D47A1]" />
            {isHi ? "लेजर एंट्री सूची / Ledger Entries" : "Ledger Entries"}
          </CardTitle>
          <CardDescription>
            {isHi
              ? "एडिट या डिलीट असंभव है; किसी त्रुटि को सुधारने के लिए केवल रिवर्सल होता है।"
              : "Rows cannot be updated or deleted; corrections occur strictly via balanced reversal entries."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <Label htmlFor="ledger-dir">Direction</Label>
              <select
                id="ledger-dir"
                value={direction}
                onChange={(e) => {
                  setDirection(e.target.value);
                  void fetchLedger(1, { direction: e.target.value });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All</option>
                <option value="CREDIT">CREDIT</option>
                <option value="DEBIT">DEBIT</option>
              </select>
            </div>

            <div>
              <Label htmlFor="ledger-cat">Category</Label>
              <select
                id="ledger-cat"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  void fetchLedger(1, { category: e.target.value });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All</option>
                <option value="OPENING_BALANCE">OPENING_BALANCE</option>
                <option value="COIN_SUPPLY">COIN_SUPPLY</option>
                <option value="COIN_ALLOCATION">COIN_ALLOCATION</option>
                <option value="COIN_RECLAIM">COIN_RECLAIM</option>
                <option value="CASH_SETTLEMENT">CASH_SETTLEMENT</option>
                <option value="REVERSAL">REVERSAL</option>
              </select>
            </div>

            <div>
              <Label htmlFor="ledger-bucket">Bucket</Label>
              <select
                id="ledger-bucket"
                value={bucket}
                onChange={(e) => {
                  setBucket(e.target.value);
                  void fetchLedger(1, { bucket: e.target.value });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All</option>
                <option value="COINS">COINS</option>
                <option value="WALLET">WALLET</option>
                <option value="CASH">CASH</option>
              </select>
            </div>

            <div>
              <Label htmlFor="ledger-from">From</Label>
              <Input
                id="ledger-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="ledger-to">To</Label>
              <Input
                id="ledger-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>

            <div className="flex items-end gap-2">
              <Button
                type="button"
                className="flex-1"
                onClick={() => void fetchLedger(1)}
              >
                <Filter className="h-4 w-4" />
                Apply
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDirection("");
                  setCategory("");
                  setBucket("");
                  setFromDate("");
                  setToDate("");
                  void fetchLedger(1, {
                    direction: "",
                    category: "",
                    bucket: "",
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
            <BrandLoader compact label={isHi ? "लेजर लोड हो रहा है..." : "Loading ledger..."} />
          ) : entries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <p className="font-bold text-[#06122E]">No ledger entries found</p>
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {entries.map((entry) => {
                  const isCredit = entry.direction === "CREDIT";
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={isCredit ? "success" : "danger"}>
                              {entry.direction}
                            </Badge>
                            <Badge variant="neutral">{entry.bucket}</Badge>
                            {entry.transactionStatus === "REVERSED" && (
                              <Badge variant="warning">REVERSED</Badge>
                            )}
                          </div>
                          <p className="mt-1 text-sm font-bold text-[#06122E]">
                            {entry.accountScope === "SYSTEM_TREASURY"
                              ? "SYSTEM_TREASURY"
                              : `@${entry.accountUser?.username ?? "user"}`}
                          </p>
                          <p className="text-xs text-slate-500">
                            {getCategoryLabel(entry.category, locale)}
                          </p>
                        </div>

                        <div className="text-right">
                          <p
                            className={`text-base font-black tabular-nums ${
                              isCredit ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            <CoinAmount value={entry.amount} sign={isCredit ? "plus" : "minus"} />
                          </p>
                          {entry.accountScope === "USER" && (
                            <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] tabular-nums text-slate-500">
                              Bal: <CoinAmount value={entry.bucketBalanceAfter} iconClassName="h-3 w-3" />
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-xs text-slate-500">
                        <span>{formatTimestampIST(entry.createdAt)}</span>
                        {entry.financialTransactionId && (
                          <Link
                            href={`/transactions/${entry.financialTransactionId}`}
                            className="font-bold text-[#0D47A1] hover:underline"
                          >
                            {entry.transactionRef ?? "View"} →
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
                      <th className="px-3 py-3 font-bold">Ref</th>
                      <th className="px-3 py-3 font-bold">Account</th>
                      <th className="px-3 py-3 font-bold">Counterparty</th>
                      <th className="px-3 py-3 font-bold">Bucket / Category</th>
                      <th className="px-3 py-3 font-bold">Dir</th>
                      <th className="px-3 py-3 text-right font-bold">Amount</th>
                      <th className="px-3 py-3 text-right font-bold">Bal After</th>
                      <th className="px-3 py-3 font-bold">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((entry) => {
                      const isCredit = entry.direction === "CREDIT";
                      return (
                        <tr key={entry.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-3 font-mono text-xs font-bold">
                            {entry.financialTransactionId ? (
                              <Link
                                href={`/transactions/${entry.financialTransactionId}`}
                                className="text-[#0D47A1] hover:underline"
                              >
                                {entry.transactionRef ?? `#${entry.id}`}
                              </Link>
                            ) : (
                              `#${entry.id}`
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs font-bold text-[#06122E]">
                            {entry.accountScope === "SYSTEM_TREASURY"
                              ? "SYSTEM_TREASURY"
                              : `@${entry.accountUser?.username ?? "-"}`}
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600">
                            {entry.counterpartyUser
                              ? `@${entry.counterpartyUser.username}`
                              : "SYSTEM_TREASURY"}
                          </td>
                          <td className="px-3 py-3 text-xs">
                            <span className="font-semibold text-[#06122E]">
                              {entry.bucket} • {getCategoryLabel(entry.category, locale)}
                            </span>
                            {entry.transactionStatus === "REVERSED" && (
                              <Badge variant="warning" className="ml-2">
                                REVERSED
                              </Badge>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <Badge variant={isCredit ? "success" : "danger"}>
                              {entry.direction}
                            </Badge>
                          </td>
                          <td
                            className={`px-3 py-3 text-right font-black tabular-nums ${
                              isCredit ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            <CoinAmount value={entry.amount} sign={isCredit ? "plus" : "minus"} />
                          </td>
                          <td className="px-3 py-3 text-right font-bold tabular-nums text-[#06122E]">
                            {entry.accountScope === "USER" ? (
                              <CoinAmount value={entry.bucketBalanceAfter} />
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-500">
                            {formatTimestampIST(entry.createdAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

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
                    onClick={() => void fetchLedger(pagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pagination.page >= pagination.totalPages || loading}
                    onClick={() => void fetchLedger(pagination.page + 1)}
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
