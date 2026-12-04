"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { UserRole } from "@prisma/client";
import { Download, FileSpreadsheet, RefreshCw, ShieldAlert } from "lucide-react";
import { formatCoins, formatTimestampIST, getCategoryLabel } from "@/components/finance/format-helpers";
import { Badge, Input } from "@/components/ui/primitives";

type ReportTab = "summary" | "activity" | "reversals" | "bets" | "parent-child";

interface ParentChildItem {
  parent: { id: string; username: string; fullName: string; role: UserRole };
  child: { id: string; username: string; fullName: string; role: UserRole };
  coinNet: string;
  plNet: string;
  matchCommNet: string;
  sessionCommNet: string;
  casinoCommNet: string;
  cashNet: string;
  updatedAt: string;
}

interface ReversalItem {
  id: string;
  transactionRef: string;
  amount: string;
  description: string;
  createdAt: string;
  actor: { username: string; fullName: string } | null;
  originalTransaction: {
    transactionRef: string;
    category: string;
  } | null;
  buckets: string[];
}

interface SummaryItem {
  period: string;
  entryCount: number;
  coinsNet: string;
  walletNet: string;
  plShareNet: string;
  matchCommNet: string;
  sessionCommNet: string;
  casinoCommNet: string;
  cashNet: string;
}

interface ActivityItem {
  id: string;
  transactionRef: string;
  category: string;
  status: string;
  totalDebit: string;
  description: string;
  buckets: string[];
  creator: { username: string } | null;
  createdAt: string;
}

interface BetItem {
  id: string;
  betRef: string;
  player: { username: string };
  market: { eventName: string; marketType: string };
  selection: string;
  side: string;
  stake: string;
  status: string;
  playerNetPl: string | null;
  placedAt: string;
}

export function FinancialReportsClient({ actorRole }: { actorRole: UserRole }) {
  const isPlayer = actorRole === "PLAYER";
  const [tab, setTab] = useState<ReportTab>(isPlayer ? "summary" : "parent-child");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [granularity, setGranularity] = useState<"DAY" | "WEEK" | "MONTH">("DAY");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [parentChildRows, setParentChildRows] = useState<ParentChildItem[]>([]);
  const [reversalRows, setReversalRows] = useState<ReversalItem[]>([]);
  const [summaryRows, setSummaryRows] = useState<SummaryItem[]>([]);
  const [activityRows, setActivityRows] = useState<ActivityItem[]>([]);
  const [betRows, setBetRows] = useState<BetItem[]>([]);

  const loadTab = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "25");
      if (fromDate) params.set("from", new Date(`${fromDate}T00:00:00+05:30`).toISOString());
      if (toDate) params.set("to", new Date(`${toDate}T23:59:59+05:30`).toISOString());
      if (tab === "summary") params.set("granularity", granularity);

      const endpointMap: Record<ReportTab, string> = {
        "parent-child": "/api/v1/reports/parent-child",
        reversals: "/api/v1/reports/reversals",
        summary: "/api/v1/reports/summary",
        activity: "/api/v1/reports/activity",
        bets: "/api/v1/bets",
      };

      const res = await fetch(`${endpointMap[tab]}?${params.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error?.messageHiEn ?? json.error?.message ?? "रिपोर्ट लोड करने में त्रुटि हुई।");
      }

      if (tab === "parent-child") {
        setParentChildRows(json.items ?? []);
        setTotalPages(json.pagination?.totalPages ?? 1);
      } else if (tab === "reversals") {
        setReversalRows(json.items ?? []);
        setTotalPages(json.pagination?.totalPages ?? 1);
      } else if (tab === "summary") {
        setSummaryRows(json.items ?? []);
        setTotalPages(1);
      } else if (tab === "activity") {
        setActivityRows(json.items ?? []);
        setTotalPages(json.pagination?.totalPages ?? 1);
      } else if (tab === "bets") {
        setBetRows(json.bets ?? []);
        setTotalPages(json.pagination?.totalPages ?? 1);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "रिपोर्ट डेटा लोड करने में समस्या आई।");
    } finally {
      setLoading(false);
    }
  }, [tab, page, fromDate, toDate, granularity]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  function handleCsvDownload() {
    const params = new URLSearchParams();
    params.set("reportType", tab);
    if (fromDate) params.set("from", new Date(`${fromDate}T00:00:00+05:30`).toISOString());
    if (toDate) params.set("to", new Date(`${toDate}T23:59:59+05:30`).toISOString());
    if (tab === "summary") params.set("granularity", granularity);
    window.location.href = `/api/v1/reports/export?${params.toString()}`;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#06122E] flex items-center gap-2">
            <FileSpreadsheet className="h-6 w-6 text-amber-600" />
            एकीकृत वित्तीय रिपोर्ट्स
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            माता-पिता व चाइल्ड 6-बकेट विवरण, दिनांक-वार सारांश, रिवर्सल इतिहास, बेट सेटलमेंट व संपूर्ण वित्तीय गतिविधि (CSV निर्यात सहित)।
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCsvDownload}
            className="inline-flex items-center rounded-xl bg-[#06122E] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c1f4a]"
          >
            <Download className="h-4 w-4 mr-1.5" />
            CSV डाउनलोड
          </button>
          <button
            type="button"
            onClick={() => void loadTab()}
            disabled={loading}
            className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#06122E] hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            ताज़ा करें
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        {!isPlayer && (
          <button
            type="button"
            onClick={() => {
              setTab("parent-child");
              setPage(1);
            }}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "parent-child" ? "bg-[#06122E] text-white" : "bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            माता-पिता / चाइल्ड विवरण
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setTab("summary");
            setPage(1);
          }}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            tab === "summary" ? "bg-[#06122E] text-white" : "bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          दिनांक / अवधि सारांश
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("activity");
            setPage(1);
          }}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            tab === "activity" ? "bg-[#06122E] text-white" : "bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          संपूर्ण वित्तीय गतिविधि
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("reversals");
            setPage(1);
          }}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            tab === "reversals" ? "bg-[#06122E] text-white" : "bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          रिवर्सल रिपोर्ट
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("bets");
            setPage(1);
          }}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            tab === "bets" ? "bg-[#06122E] text-white" : "bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          बेट सेटलमेंट रिपोर्ट
        </button>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        {tab !== "parent-child" && (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">प्रारंभ दिनांक</label>
              <Input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">अंतिम दिनांक</label>
              <Input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} />
            </div>
            {tab === "summary" && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">अवधि समूह</label>
                <select
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#06122E]"
                  value={granularity}
                  onChange={(e) => setGranularity(e.target.value as "DAY" | "WEEK" | "MONTH")}
                >
                  <option value="DAY">दैनिक</option>
                  <option value="WEEK">साप्ताहिक</option>
                  <option value="MONTH">मासिक</option>
                </select>
              </div>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          {tab === "parent-child" && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">माता-पिता</th>
                  <th className="px-3 py-2 text-left font-semibold">चाइल्ड</th>
                  <th className="px-3 py-2 text-right font-semibold">कॉइन नेट</th>
                  <th className="px-3 py-2 text-right font-semibold">P&L नेट</th>
                  <th className="px-3 py-2 text-right font-semibold">मैच कमीशन</th>
                  <th className="px-3 py-2 text-right font-semibold">सेशन कमीशन</th>
                  <th className="px-3 py-2 text-right font-semibold">कैसीनो कमीशन</th>
                  <th className="px-3 py-2 text-right font-semibold">कैश नेट</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">रिपोर्ट लोड हो रही है...</td></tr>
                ) : parentChildRows.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">कोई पेयरवाइज रिकॉर्ड नहीं मिला।</td></tr>
                ) : (
                  parentChildRows.map((r, idx) => (
                    <tr key={`${r.parent.id}-${r.child.id}-${idx}`}>
                      <td className="px-3 py-2 font-semibold">@{r.parent.username}</td>
                      <td className="px-3 py-2 font-semibold">@{r.child.username}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.coinNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.plNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.matchCommNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.sessionCommNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.casinoCommNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.cashNet, 2)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "summary" && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">अवधि</th>
                  <th className="px-3 py-2 text-right font-semibold">प्रविष्टियाँ</th>
                  <th className="px-3 py-2 text-right font-semibold">कॉइन्स नेट</th>
                  <th className="px-3 py-2 text-right font-semibold">वॉलेट नेट</th>
                  <th className="px-3 py-2 text-right font-semibold">P&L नेट</th>
                  <th className="px-3 py-2 text-right font-semibold">मैच कमीशन</th>
                  <th className="px-3 py-2 text-right font-semibold">सेशन कमीशन</th>
                  <th className="px-3 py-2 text-right font-semibold">कैसीनो कमीशन</th>
                  <th className="px-3 py-2 text-right font-semibold">कैश नेट</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">सारांश लोड हो रहा है...</td></tr>
                ) : summaryRows.length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">कोई अवधि सारांश डेटा नहीं मिला।</td></tr>
                ) : (
                  summaryRows.map((r) => (
                    <tr key={r.period}>
                      <td className="px-3 py-2 font-mono font-semibold">{r.period}</td>
                      <td className="px-3 py-2 text-right font-mono">{r.entryCount}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.coinsNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.walletNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.plShareNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.matchCommNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.sessionCommNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.casinoCommNet, 2)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(r.cashNet, 2)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "activity" && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Ref</th>
                  <th className="px-3 py-2 text-left font-semibold">श्रेणी</th>
                  <th className="px-3 py-2 text-right font-semibold">राशि (Coins)</th>
                  <th className="px-3 py-2 text-left font-semibold">स्थिति</th>
                  <th className="px-3 py-2 text-left font-semibold">विवरण</th>
                  <th className="px-3 py-2 text-left font-semibold">दिनांक</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">गतिविधि लोड हो रही है...</td></tr>
                ) : activityRows.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">कोई वित्तीय गतिविधि नहीं मिली।</td></tr>
                ) : (
                  activityRows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono">{r.transactionRef}</td>
                      <td className="px-3 py-2">{getCategoryLabel(r.category)}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">{formatCoins(r.totalDebit, 2)}</td>
                      <td className="px-3 py-2"><Badge variant={r.status === "REVERSED" ? "danger" : "success"}>{r.status === "REVERSED" ? "रिवर्स्ड" : "पोस्टेड"}</Badge></td>
                      <td className="px-3 py-2 text-slate-600">{r.description}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatTimestampIST(r.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "reversals" && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">रिवर्सल Ref</th>
                  <th className="px-3 py-2 text-left font-semibold">मूल Ref व श्रेणी</th>
                  <th className="px-3 py-2 text-right font-semibold">राशि (Coins)</th>
                  <th className="px-3 py-2 text-left font-semibold">कारण</th>
                  <th className="px-3 py-2 text-left font-semibold">दिनांक</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">रिवर्सल रिपोर्ट लोड हो रही है...</td></tr>
                ) : reversalRows.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">कोई रिवर्सल रिकॉर्ड नहीं मिला।</td></tr>
                ) : (
                  reversalRows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono">{r.transactionRef}</td>
                      <td className="px-3 py-2">
                        <span className="font-mono">{r.originalTransaction?.transactionRef ?? "—"}</span>
                        {r.originalTransaction && (
                          <span className="ml-1.5 text-slate-500">({getCategoryLabel(r.originalTransaction.category)})</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">{formatCoins(r.amount, 2)}</td>
                      <td className="px-3 py-2 text-slate-600">{r.description}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatTimestampIST(r.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tab === "bets" && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">बेट Ref</th>
                  <th className="px-3 py-2 text-left font-semibold">खिलाड़ी</th>
                  <th className="px-3 py-2 text-left font-semibold">मार्केट</th>
                  <th className="px-3 py-2 text-right font-semibold">दांव (Coins)</th>
                  <th className="px-3 py-2 text-left font-semibold">स्थिति</th>
                  <th className="px-3 py-2 text-right font-semibold">शुद्ध P&L</th>
                  <th className="px-3 py-2 text-left font-semibold">समय</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">बेट रिपोर्ट लोड हो रही है...</td></tr>
                ) : betRows.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">कोई बेट रिकॉर्ड नहीं मिला।</td></tr>
                ) : (
                  betRows.map((b) => (
                    <tr key={b.id}>
                      <td className="px-3 py-2 font-mono">{b.betRef}</td>
                      <td className="px-3 py-2">@{b.player.username}</td>
                      <td className="px-3 py-2">{b.market.eventName} ({b.market.marketType})</td>
                      <td className="px-3 py-2 text-right font-mono">{formatCoins(b.stake, 2)}</td>
                      <td className="px-3 py-2"><Badge variant={b.status === "WON" ? "success" : b.status === "LOST" ? "danger" : "warning"}>{b.status}</Badge></td>
                      <td className="px-3 py-2 text-right font-mono">{b.playerNetPl !== null ? formatCoins(b.playerNetPl, 2) : "—"}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatTimestampIST(b.placedAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#06122E] disabled:opacity-50"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              पिछला पृष्ठ
            </button>
            <span className="text-xs text-slate-600">पृष्ठ {page} / {totalPages}</span>
            <button
              type="button"
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#06122E] disabled:opacity-50"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              अगला पृष्ठ
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
