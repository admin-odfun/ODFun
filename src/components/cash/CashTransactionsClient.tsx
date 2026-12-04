"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calendar,
  FileBarChart2,
  Filter,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
} from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { CoinAmount } from "@/components/brand/CoinIcon";
import { CricketBallSvg } from "@/components/brand/CricketElements";
import {
  formatTimestampIST,
  getPaymentMethodLabel,
} from "@/components/finance/format-helpers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

export interface CashTransactionItemDto {
  id: string;
  financialTransactionId: string | null;
  transactionRef: string;
  direction: "CHILD_TO_PARENT" | "PARENT_TO_CHILD";
  viewerPerspective: "CASH_RECEIVED" | "CASH_PAID" | "OVERSIGHT";
  perspectiveUserId: string;
  parentUser: { id: string; username: string; fullName: string; role: string };
  childUser: { id: string; username: string; fullName: string; role: string };
  payerUser: { id: string; username: string; fullName: string; role: string };
  receiverUser: { id: string; username: string; fullName: string; role: string };
  counterpartyUser: { id: string; username: string; fullName: string; role: string };
  amount: string;
  paymentMethod: string;
  externalRef: string | null;
  transactionDate: string;
  status: string;
  isSelfReportedUnverified: boolean;
  notes: string | null;
  createdByUser: { id: string; username: string; fullName: string; role: string };
  createdAt: string;
}

export interface CashSummaryDto {
  perspectiveUserId: string;
  grossCashReceived: string;
  receivedCount: number;
  grossCashPaid: string;
  paidCount: number;
  netCashMovement: string;
  totalTransactions: number;
  statusBreakdown: {
    recordedCount: number;
    reversedCount: number;
  };
  statusModel: {
    confirmationWorkflowApproved: boolean;
    defaultStatus: string;
    disclosure: string;
  };
}

export interface CashReportsDto {
  summary: CashSummaryDto;
  receivedReport: { totalAmount: string; count: number; items: CashTransactionItemDto[] };
  paidReport: { totalAmount: string; count: number; items: CashTransactionItemDto[] };
  byMethod: Array<{
    paymentMethod: string;
    receivedAmount: string;
    paidAmount: string;
    netMovement: string;
    grossVolume: string;
    txCount: number;
  }>;
  byUser: Array<{
    user: { id: string; username: string; fullName: string; role: string };
    receivedAmount: string;
    paidAmount: string;
    netMovement: string;
    txCount: number;
  }>;
  byPair: Array<{
    parentUser: { id: string; username: string; fullName: string; role: string };
    childUser: { id: string; username: string; fullName: string; role: string };
    childToParentTotal: string;
    parentToChildTotal: string;
    netCashFromParentView: string;
    pcbCashNet: string;
    txCount: number;
  }>;
  byDate: Array<{
    date: string;
    receivedAmount: string;
    paidAmount: string;
    netMovement: string;
    grossVolume: string;
    txCount: number;
  }>;
  byStatus: Array<{
    status: string;
    totalAmount: string;
    txCount: number;
  }>;
}

type ActiveTab = "history" | "received" | "paid" | "byMethod" | "byUser" | "byPair" | "byDate";

export function CashTransactionsClient({
  initialSummary,
  initialTransactions,
  initialPagination,
  initialReports,
  actorRole,
  locale,
}: {
  initialSummary: CashSummaryDto;
  initialTransactions: CashTransactionItemDto[];
  initialPagination: { page: number; limit: number; total: number; totalPages: number };
  initialReports: CashReportsDto;
  actorRole: string;
  locale: "hi-en" | "en";
}) {
  const [summary, setSummary] = useState<CashSummaryDto>(initialSummary);
  const [transactions, setTransactions] =
    useState<CashTransactionItemDto[]>(initialTransactions);
  const [pagination, setPagination] = useState(initialPagination);
  const [reports, setReports] = useState<CashReportsDto>(initialReports);

  const [activeTab, setActiveTab] = useState<ActiveTab>("history");
  const [search, setSearch] = useState("");
  const [perspective, setPerspective] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [status, setStatus] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isHi = locale !== "en";
  const canCreate = actorRole !== "PLAYER";

  function buildFilterQueryString(
    page: number,
    overrides?: {
      search?: string;
      perspective?: string;
      paymentMethod?: string;
      status?: string;
      fromDate?: string;
      toDate?: string;
    }
  ) {
    const qSearch = overrides?.search ?? search;
    const qPersp = overrides?.perspective ?? perspective;
    const qMethod = overrides?.paymentMethod ?? paymentMethod;
    const qStatus = overrides?.status ?? status;
    const qFrom = overrides?.fromDate ?? fromDate;
    const qTo = overrides?.toDate ?? toDate;

    const qs = new URLSearchParams({ page: String(page), limit: "20" });
    if (qSearch.trim()) qs.set("search", qSearch.trim());
    if (qPersp) qs.set("perspective", qPersp);
    if (qMethod) qs.set("paymentMethod", qMethod);
    if (qStatus) qs.set("status", qStatus);
    if (qFrom) qs.set("from", new Date(qFrom).toISOString());
    if (qTo) qs.set("to", new Date(`${qTo}T23:59:59.999Z`).toISOString());
    return qs;
  }

  async function fetchCashData(
    page = 1,
    overrides?: {
      search?: string;
      perspective?: string;
      paymentMethod?: string;
      status?: string;
      fromDate?: string;
      toDate?: string;
    }
  ) {
    setLoading(true);
    setError(null);
    try {
      const listQs = buildFilterQueryString(page, overrides);
      const repQs = buildFilterQueryString(1, overrides);
      repQs.delete("page");
      repQs.delete("limit");

      const [listRes, reportsRes] = await Promise.all([
        fetch(`/api/v1/cash/transactions?${listQs.toString()}`, { cache: "no-store" }),
        fetch(`/api/v1/cash/reports?${repQs.toString()}`, { cache: "no-store" }),
      ]);
      const listJson = await listRes.json();
      const reportsJson = await reportsRes.json();

      if (!listRes.ok) {
        throw new Error(listJson?.error?.messageHiEn ?? listJson?.error?.message ?? "Failed to fetch cash transactions");
      }
      if (!reportsRes.ok) {
        throw new Error(reportsJson?.error?.messageHiEn ?? reportsJson?.error?.message ?? "Failed to fetch cash reports");
      }

      setTransactions(listJson.transactions ?? []);
      setPagination(listJson.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 });
      if (reportsJson.reports) {
        setReports(reportsJson.reports);
        if (reportsJson.reports.summary) {
          setSummary(reportsJson.reports.summary);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load cash ledger");
    } finally {
      setLoading(false);
    }
  }

  function handleResetFilters() {
    setSearch("");
    setPerspective("");
    setPaymentMethod("");
    setStatus("");
    setFromDate("");
    setToDate("");
    void fetchCashData(1, {
      search: "",
      perspective: "",
      paymentMethod: "",
      status: "",
      fromDate: "",
      toDate: "",
    });
  }

  const netIsNegative = summary.netCashMovement.startsWith("-");

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
              <CricketBallSvg className="h-4 w-4" />
              <span>Real Cash Module • Separate From Coin Wallet</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
              {isHi ? "कैश ट्रांजैक्शन व रिपोर्ट / Cash Transactions" : "Cash Transactions & Reports"}
            </h1>
            <p className="mt-1 text-sm text-slate-200">
              {isHi
                ? "डायरेक्ट पेरेंट-चाइल्ड कैश प्राप्ति (Cash Received) व भुगतान (Cash Paid) — कॉइन वॉलेट से पूरी तरह अलग"
                : "Shared parent-child Cash Received & Cash Paid ledger — strictly isolated from Coin Wallet & P&L"}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {canCreate && (
              <Link
                href="/cash-transactions/new"
                data-testid="new-cash-tx-link"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-4 text-sm font-extrabold text-[#06122E] hover:brightness-95"
              >
                <PlusCircle className="h-4 w-4" />
                {isHi ? "कैश दर्ज करें / Record Cash" : "Record Cash"}
              </Link>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => void fetchCashData(pagination.page)}
              disabled={loading}
              className="border-white/30 bg-white/10 text-white hover:bg-white/20"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              {isHi ? "रिफ्रेश" : "Refresh"}
            </Button>
          </div>
        </div>
      </div>

      {/* Explicit Status & Coin Separation Disclosure */}
      <div
        data-testid="cash-status-disclosure"
        className="flex items-start gap-2.5 rounded-xl border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-xs font-semibold text-[#06122E]"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div>
          <p className="font-bold">
            {isHi
              ? "स्व-दर्ज एंट्री स्थिति (RECORDED) एवं वॉलेट पृथक्करण:"
              : "Self-Reported Status (RECORDED) & Wallet Separation:"}
          </p>
          <p className="mt-0.5 text-slate-700">
            {isHi
              ? "सभी कैश एंट्री RECORDED (स्व-दर्ज — पेमेंट गेटवे या प्रतिपक्ष द्वारा स्वतः सत्यापित नहीं) के रूप में सहेजी जाती हैं और कॉइन वॉलेट बैलेंस को बिल्कुल नहीं बदलतीं।"
              : "All cash entries are stored as RECORDED (self-reported, not gateway- or counterparty-verified) and never change Coin Wallet or P&L/Commission balances."}
          </p>
        </div>
      </div>

      {/* KPI Overview Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">
              {isHi ? "कुल कैश प्राप्त / Cash Received" : "Gross Cash Received"}
            </CardTitle>
            <ArrowDownLeft className="h-4 w-4 text-emerald-700" />
          </CardHeader>
          <CardContent>
            <p
              data-testid="cash-kpi-received"
              className="text-2xl font-black tabular-nums text-emerald-700"
            >
              <CoinAmount value={summary.grossCashReceived} showUnit iconClassName="h-5 w-5" />
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {summary.receivedCount} {isHi ? "एंट्री प्राप्त" : "received entries"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-red-600">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">
              {isHi ? "कुल कैश भुगतान / Cash Paid" : "Gross Cash Paid"}
            </CardTitle>
            <ArrowUpRight className="h-4 w-4 text-red-700" />
          </CardHeader>
          <CardContent>
            <p
              data-testid="cash-kpi-paid"
              className="text-2xl font-black tabular-nums text-red-700"
            >
              <CoinAmount value={summary.grossCashPaid} showUnit iconClassName="h-5 w-5" />
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {summary.paidCount} {isHi ? "भुगतान एंट्री" : "paid entries"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-[#0D47A1]">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">
              {isHi ? "शुद्ध कैश मूवमेंट / Net Cash Movement" : "Net Cash Movement"}
            </CardTitle>
            <Banknote className="h-4 w-4 text-[#0D47A1]" />
          </CardHeader>
          <CardContent>
            <p
              data-testid="cash-kpi-net"
              className={`text-2xl font-black tabular-nums ${
                netIsNegative ? "text-red-700" : "text-[#06122E]"
              }`}
            >
              <CoinAmount value={summary.netCashMovement} showUnit iconClassName="h-5 w-5" />
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {isHi
                ? "प्राप्त − भुगतान (वॉलेट बैलेंस नहीं है)"
                : "Received − Paid (Not Wallet Balance)"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-amber-500">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">
              {isHi ? "कुल ट्रांजैक्शन / Total Transactions" : "Total Transactions"}
            </CardTitle>
            <FileBarChart2 className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <p
              data-testid="cash-kpi-total"
              className="text-2xl font-black tabular-nums text-[#06122E]"
            >
              {summary.totalTransactions}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Recorded: <strong>{summary.statusBreakdown.recordedCount}</strong> • Reversed:{" "}
              <strong>{summary.statusBreakdown.reversedCount}</strong>
            </p>
          </CardContent>
        </Card>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
        >
          {error}
        </div>
      )}

      {/* Navigation Tabs for History & Reports */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["history", isHi ? "लेन-देन इतिहास / History" : "Transaction History"],
            ["received", isHi ? "कैश प्राप्त रिपोर्ट / Cash Received" : "Cash Received Report"],
            ["paid", isHi ? "कैश भुगतान रिपोर्ट / Cash Paid" : "Cash Paid Report"],
            ["byMethod", isHi ? "भुगतान माध्यम / Methods" : "Method-wise Report"],
            ["byUser", isHi ? "यूज़र रिपोर्ट / User-wise" : "User-wise Report"],
            ["byPair", isHi ? "पेरेंट-चाइल्ड / Pairwise" : "Parent-Child Report"],
            ["byDate", isHi ? "दिनांक रिपोर्ट / Date-wise" : "Date-wise Report"],
          ] as Array<[ActiveTab, string]>
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            data-testid={`cash-tab-${tabKey}`}
            onClick={() => setActiveTab(tabKey)}
            className={`min-h-[42px] rounded-xl border px-3.5 text-xs font-extrabold transition-colors cursor-pointer sm:text-sm ${
              activeTab === tabKey
                ? "border-[#0D47A1] bg-[#0D47A1] text-white"
                : "border-slate-300 bg-white text-[#06122E] hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Filters Toolbar */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="h-4 w-4 text-[#0D47A1]" />
            {isHi ? "फ़िल्टर व खोज / Filters & Search" : "Filters & Search"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <Label htmlFor="cash-search">Search (Ref, User, External Ref)</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <Input
                  id="cash-search"
                  data-testid="cash-search-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="TXN-CASH-... / username / UTR"
                  className="pl-9"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="cash-perspective">Type / प्रकार</Label>
              <select
                id="cash-perspective"
                data-testid="cash-perspective-filter"
                value={perspective}
                onChange={(e) => {
                  setPerspective(e.target.value);
                  void fetchCashData(1, { perspective: e.target.value });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All</option>
                <option value="CASH_RECEIVED">Cash Received / प्राप्त</option>
                <option value="CASH_PAID">Cash Paid / भुगतान</option>
              </select>
            </div>

            <div>
              <Label htmlFor="cash-method">Method / माध्यम</Label>
              <select
                id="cash-method"
                data-testid="cash-method-filter"
                value={paymentMethod}
                onChange={(e) => {
                  setPaymentMethod(e.target.value);
                  void fetchCashData(1, { paymentMethod: e.target.value });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All</option>
                <option value="CASH">CASH</option>
                <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                <option value="UPI">UPI</option>
                <option value="OTHER">OTHER</option>
              </select>
            </div>

            <div>
              <Label htmlFor="cash-status">Status / स्थिति</Label>
              <select
                id="cash-status"
                data-testid="cash-status-filter"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  void fetchCashData(1, { status: e.target.value });
                }}
                className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All</option>
                <option value="RECORDED">RECORDED</option>
                <option value="REVERSED">REVERSED</option>
              </select>
            </div>

            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                data-testid="cash-apply-filters-btn"
                onClick={() => void fetchCashData(1)}
              >
                Apply
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleResetFilters}
              >
                Reset
              </Button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label htmlFor="cash-from">From Date</Label>
              <Input
                id="cash-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="cash-to">To Date</Label>
              <Input
                id="cash-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {loading && <BrandLoader label="Loading cash records..." />}

      {/* TAB 1: Transaction History */}
      {!loading && activeTab === "history" && (
        <Card>
          <CardHeader>
            <CardTitle>{isHi ? "कैश लेन-देन इतिहास / Transaction History" : "Cash Transaction History"}</CardTitle>
            <CardDescription>
              {isHi
                ? "एक साझा ट्रांजैक्शन दोनों प्रतिभागियों को उनके दृष्टिकोण (प्राप्त बनाम भुगतान) से दिखता है।"
                : "Each shared transaction is shown automatically from your participant perspective."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {transactions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center text-sm text-slate-600">
                {isHi
                  ? "अभी कोई कैश ट्रांजैक्शन रिकॉर्ड नहीं हुआ है।"
                  : "No cash transactions match the current filters."}
              </div>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="space-y-3 md:hidden">
                  {transactions.map((item) => {
                    const isRecv = item.viewerPerspective === "CASH_RECEIVED";
                    const isPaid = item.viewerPerspective === "CASH_PAID";
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant={isRecv ? "success" : isPaid ? "danger" : "neutral"}
                              >
                                {isRecv
                                  ? "Cash Received / प्राप्त"
                                  : isPaid
                                    ? "Cash Paid / भुगतान"
                                    : "Branch Oversight"}
                              </Badge>
                              <Badge variant={item.status === "REVERSED" ? "warning" : "default"}>
                                {item.status}
                              </Badge>
                            </div>
                            <p className="mt-1.5 text-sm font-bold text-[#06122E] truncate">
                              @{item.payerUser.username} → @{item.receiverUser.username}
                            </p>
                            <p className="text-xs text-slate-500">
                              {getPaymentMethodLabel(item.paymentMethod, locale)}
                              {item.externalRef ? ` • Ref: ${item.externalRef}` : ""}
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <p
                              className={`text-base font-black tabular-nums ${
                                isRecv ? "text-emerald-700" : isPaid ? "text-red-700" : "text-[#06122E]"
                              }`}
                            >
                              <CoinAmount
                                value={item.amount}
                                sign={isRecv ? "plus" : isPaid ? "minus" : "none"}
                              />
                            </p>
                            <p className="text-[11px] text-slate-500">
                              By @{item.createdByUser.username}
                            </p>
                          </div>
                        </div>

                        <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                          <Link
                            href={`/cash-transactions/${item.id}`}
                            className="font-mono font-bold text-[#0D47A1] underline"
                          >
                            {item.transactionRef}
                          </Link>
                          <span>{formatTimestampIST(item.transactionDate)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[#06122E] text-xs uppercase text-slate-200">
                      <tr>
                        <th className="px-4 py-3">Transaction Ref</th>
                        <th className="px-4 py-3">Date (IST)</th>
                        <th className="px-4 py-3">Participants (Payer → Receiver)</th>
                        <th className="px-4 py-3">Your View</th>
                        <th className="px-4 py-3">Method</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Created By</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {transactions.map((item) => {
                        const isRecv = item.viewerPerspective === "CASH_RECEIVED";
                        const isPaid = item.viewerPerspective === "CASH_PAID";
                        return (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-mono text-xs font-bold">
                              <Link
                                href={`/cash-transactions/${item.id}`}
                                className="text-[#0D47A1] hover:underline"
                              >
                                {item.transactionRef}
                              </Link>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              {formatTimestampIST(item.transactionDate)}
                            </td>
                            <td className="px-4 py-3 text-xs font-semibold text-[#06122E]">
                              @{item.payerUser.username} → @{item.receiverUser.username}
                            </td>
                            <td className="px-4 py-3">
                              <Badge
                                variant={isRecv ? "success" : isPaid ? "danger" : "neutral"}
                              >
                                {isRecv
                                  ? "Cash Received / प्राप्त"
                                  : isPaid
                                    ? "Cash Paid / भुगतान"
                                    : "Oversight"}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-xs">
                              <span className="font-semibold text-[#06122E]">
                                {getPaymentMethodLabel(item.paymentMethod, locale)}
                              </span>
                              {item.externalRef && (
                                <span className="block font-mono text-[11px] text-slate-500">
                                  {item.externalRef}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={item.status === "REVERSED" ? "warning" : "default"}>
                                {item.status}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              @{item.createdByUser.username}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-black tabular-nums ${
                                isRecv ? "text-emerald-700" : isPaid ? "text-red-700" : "text-[#06122E]"
                              }`}
                            >
                              <CoinAmount
                                value={item.amount}
                                sign={isRecv ? "plus" : isPaid ? "minus" : "none"}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
                  <span>
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pagination.page <= 1}
                      onClick={() => void fetchCashData(pagination.page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pagination.page >= pagination.totalPages}
                      onClick={() => void fetchCashData(pagination.page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2 & 3: Dedicated Cash Received & Cash Paid Reports */}
      {!loading && (activeTab === "received" || activeTab === "paid") && (
        <Card>
          <CardHeader>
            <CardTitle>
              {activeTab === "received"
                ? isHi
                  ? "कैश प्राप्त रिपोर्ट / Cash Received Report"
                  : "Cash Received Report"
                : isHi
                  ? "कैश भुगतान रिपोर्ट / Cash Paid Report"
                  : "Cash Paid Report"}
            </CardTitle>
            <CardDescription className="flex items-center gap-1">
              Total:{" "}
              <strong>
                <CoinAmount
                  value={
                    activeTab === "received"
                      ? reports.receivedReport.totalAmount
                      : reports.paidReport.totalAmount
                  }
                  showUnit
                  iconClassName="h-3.5 w-3.5"
                />
              </strong>{" "}
              (
              {activeTab === "received"
                ? reports.receivedReport.count
                : reports.paidReport.count}{" "}
              transactions)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {(activeTab === "received"
              ? reports.receivedReport.items
              : reports.paidReport.items
            ).length === 0 ? (
              <p className="text-sm text-slate-500">No active records found in this direction.</p>
            ) : (
              (activeTab === "received"
                ? reports.receivedReport.items
                : reports.paidReport.items
              ).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <Link
                      href={`/cash-transactions/${item.id}`}
                      className="font-mono text-xs font-bold text-[#0D47A1] hover:underline"
                    >
                      {item.transactionRef}
                    </Link>
                    <p className="text-sm font-bold text-[#06122E]">
                      @{item.payerUser.username} → @{item.receiverUser.username}
                    </p>
                    <p className="text-xs text-slate-500">
                      {getPaymentMethodLabel(item.paymentMethod, locale)} •{" "}
                      {formatTimestampIST(item.transactionDate)}
                    </p>
                  </div>
                  <p
                    className={`text-lg font-black tabular-nums ${
                      activeTab === "received" ? "text-emerald-700" : "text-red-700"
                    }`}
                  >
                    <CoinAmount value={item.amount} showUnit />
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 4: Payment-Method-wise Report */}
      {!loading && activeTab === "byMethod" && (
        <Card>
          <CardHeader>
            <CardTitle>
              {isHi ? "भुगतान माध्यम रिपोर्ट / Payment Method Report" : "Payment Method Report"}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {reports.byMethod.length === 0 ? (
              <p className="text-sm text-slate-500">No active cash records yet.</p>
            ) : (
              reports.byMethod.map((row) => (
                <div
                  key={row.paymentMethod}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5"
                >
                  <p className="font-extrabold text-[#06122E]">
                    {getPaymentMethodLabel(row.paymentMethod, locale)}
                  </p>
                  <p className="text-xs text-slate-600">Transactions: {row.txCount}</p>
                  <p className="flex items-center gap-1 text-xs font-semibold text-emerald-700">
                    Received: <CoinAmount value={row.receivedAmount} iconClassName="h-3.5 w-3.5" />
                  </p>
                  <p className="flex items-center gap-1 text-xs font-semibold text-red-700">
                    Paid: <CoinAmount value={row.paidAmount} iconClassName="h-3.5 w-3.5" />
                  </p>
                  <p className="flex items-center gap-1 text-xs font-bold text-[#0D47A1]">
                    Total Volume: <CoinAmount value={row.grossVolume} showUnit iconClassName="h-3.5 w-3.5" />
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 5: User-wise Report */}
      {!loading && activeTab === "byUser" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5 text-[#0D47A1]" />
              {isHi ? "यूज़र-वार कैश रिपोर्ट / User-wise Cash History" : "User-wise Cash Report"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {reports.byUser.length === 0 ? (
              <p className="text-sm text-slate-500">No user cash activity found.</p>
            ) : (
              reports.byUser.map((entry) => (
                <div
                  key={entry.user.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-bold text-[#06122E]">
                      @{entry.user.username}{" "}
                      <span className="text-xs font-semibold text-slate-500">
                        ({entry.user.role})
                      </span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {entry.user.fullName} • {entry.txCount} records
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs font-bold tabular-nums">
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      Recv: <CoinAmount value={entry.receivedAmount} iconClassName="h-3.5 w-3.5" />
                    </span>
                    <span className="inline-flex items-center gap-1 text-red-700">
                      Paid: <CoinAmount value={entry.paidAmount} iconClassName="h-3.5 w-3.5" />
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#06122E]">
                      Net: <CoinAmount value={entry.netMovement} showUnit iconClassName="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 6: Parent-Child Pairwise Report */}
      {!loading && activeTab === "byPair" && (
        <Card>
          <CardHeader>
            <CardTitle>
              {isHi
                ? "पेरेंट-चाइल्ड पेयर रिपोर्ट / Parent-Child Pairwise Cash Summary"
                : "Parent-Child Cash History"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {reports.byPair.length === 0 ? (
              <p className="text-sm text-slate-500">No pairwise parent-child cash records yet.</p>
            ) : (
              reports.byPair.map((pair) => (
                <div
                  key={`${pair.parentUser.id}:${pair.childUser.id}`}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-bold text-[#06122E]">
                      Parent @{pair.parentUser.username} ({pair.parentUser.role}) ↔ Child @
                      {pair.childUser.username} ({pair.childUser.role})
                    </p>
                    <p className="text-xs text-slate-500">{pair.txCount} shared transactions</p>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs font-bold tabular-nums">
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      Child → Parent: <CoinAmount value={pair.childToParentTotal} iconClassName="h-3.5 w-3.5" />
                    </span>
                    <span className="inline-flex items-center gap-1 text-red-700">
                      Parent → Child: <CoinAmount value={pair.parentToChildTotal} iconClassName="h-3.5 w-3.5" />
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#0D47A1]">
                      Pair Net: <CoinAmount value={pair.netCashFromParentView} showUnit iconClassName="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 7: Date-wise Report */}
      {!loading && activeTab === "byDate" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-[#0D47A1]" />
              {isHi ? "दिनांक-वार रिपोर्ट / Date-wise Cash Report (IST)" : "Date-wise Cash Report (IST)"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {reports.byDate.length === 0 ? (
              <p className="text-sm text-slate-500">No date-wise cash entries found.</p>
            ) : (
              reports.byDate.map((row) => (
                <div
                  key={row.date}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-mono text-sm font-bold text-[#06122E]">{row.date}</p>
                    <p className="text-xs text-slate-500">{row.txCount} transactions</p>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs font-bold tabular-nums">
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      Recv: <CoinAmount value={row.receivedAmount} iconClassName="h-3.5 w-3.5" />
                    </span>
                    <span className="inline-flex items-center gap-1 text-red-700">
                      Paid: <CoinAmount value={row.paidAmount} iconClassName="h-3.5 w-3.5" />
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#0D47A1]">
                      Volume: <CoinAmount value={row.grossVolume} showUnit iconClassName="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
