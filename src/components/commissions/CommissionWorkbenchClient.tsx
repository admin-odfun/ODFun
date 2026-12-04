"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { UserRole } from "@prisma/client";
import { BadgePercent, CheckCircle2, Filter, RefreshCw, ShieldAlert } from "lucide-react";
import { CoinIcon } from "@/components/brand/CoinIcon";
import { formatCoins, formatTimestampIST } from "@/components/finance/format-helpers";
import { Badge, Input } from "@/components/ui/primitives";

interface PolicyChildRow {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  status: string;
  matchCommPct: string;
  sessionCommPct: string;
  casinoCommPct: string;
  downlineMatchAllocatedPct: string;
  downlineSessionAllocatedPct: string;
  downlineCasinoAllocatedPct: string;
  casinoCategoryConfigs?: Array<{
    id: string;
    gameCategory: string;
    providerCode: string;
    casinoCommPct: string;
    effectiveFrom: string;
  }>;
  canEdit: boolean;
  effectiveFrom: string | null;
}

interface PolicyOverviewResponse {
  actor: {
    userId: string;
    role: UserRole;
    canConfigureDownline: boolean;
    matchCommCapPct: string;
    sessionCommCapPct: string;
    casinoCommCapPct: string;
    matchAllocatedPct: string;
    matchRemainingPct: string;
    sessionAllocatedPct: string;
    sessionRemainingPct: string;
    casinoAllocatedPct: string;
    casinoRemainingPct: string;
  };
  directChildren: PolicyChildRow[];
}

interface StatementItem {
  id: string;
  settlementRef: string;
  commissionType: "MATCH" | "SESSION" | "CASINO";
  status: "POSTED" | "ZERO_NOOP" | "REVERSED";
  basisAmount: string;
  totalCommission: string;
  settledAt: string;
  bet: {
    id: string;
    betRef: string;
    betType: string;
    status: string;
    stake: string;
    playerNetPl: string | null;
    player: { id: string; username: string; fullName: string };
    market: { id: string; eventName: string; marketType: string };
  };
  financialTransaction: {
    id: string;
    transactionRef: string;
    status: string;
    reversedByTransaction: {
      id: string;
      transactionRef: string;
      createdAt: string;
    } | null;
  } | null;
  distributions: Array<{
    id: string;
    beneficiaryUserId: string;
    beneficiaryUsername: string;
    beneficiaryFullName: string;
    role: UserRole;
    ratePct: string;
    basisAmount: string;
    commissionAmount: string;
  }>;
}

interface StatementsResponse {
  summary: {
    actorMatchCommissionNet: string;
    actorSessionCommissionNet: string;
    actorCasinoCommissionNet: string;
    actorTotalCommissionNet: string;
    reversedSettlementCount: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  items: StatementItem[];
}

const ROLE_LABELS_HI: Record<UserRole, string> = {
  MASTER_ADMIN: "मास्टर एडमिन",
  MASTER: "मास्टर",
  SUPER_AGENT: "सुपर एजेंट",
  AGENT: "एजेंट",
  PLAYER: "खिलाड़ी",
};

const STATUS_LABELS_HI: Record<string, { label: string; variant: "success" | "warning" | "danger" }> = {
  POSTED: { label: "पोस्टेड", variant: "success" },
  ZERO_NOOP: { label: "शून्य", variant: "warning" },
  REVERSED: { label: "रिवर्स्ड", variant: "danger" },
};

export function CommissionWorkbenchClient({ actorRole }: { actorRole: UserRole }) {
  const [activeTab, setActiveTab] = useState<"statements" | "policy">("statements");
  const [policy, setPolicy] = useState<PolicyOverviewResponse | null>(null);
  const [statements, setStatements] = useState<StatementsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [page, setPage] = useState(1);

  const [editingChild, setEditingChild] = useState<PolicyChildRow | null>(null);
  const [editMatchPct, setEditMatchPct] = useState("");
  const [editSessionPct, setEditSessionPct] = useState("");
  const [editCasinoPct, setEditCasinoPct] = useState("");
  const [editCasinoCategory, setEditCasinoCategory] = useState("");
  const [editReason, setEditReason] = useState("");
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "20");
      if (typeFilter === "MATCH" || typeFilter === "SESSION" || typeFilter === "CASINO") {
        params.set("commissionType", typeFilter);
      }
      if (statusFilter === "POSTED" || statusFilter === "ZERO_NOOP" || statusFilter === "REVERSED") {
        params.set("status", statusFilter);
      }

      const [policyRes, stmtRes] = await Promise.all([
        fetch("/api/v1/commissions"),
        fetch(`/api/v1/commissions/statements?${params.toString()}`),
      ]);

      if (!policyRes.ok) {
        const err = await policyRes.json().catch(() => ({}));
        throw new Error(err.error?.messageHiEn ?? err.messageHi ?? "कमीशन नीति लोड करने में त्रुटि हुई।");
      }
      if (!stmtRes.ok) {
        const err = await stmtRes.json().catch(() => ({}));
        throw new Error(err.error?.messageHiEn ?? err.messageHi ?? "कमीशन विवरण लोड करने में त्रुटि हुई।");
      }

      const [policyJson, stmtJson] = (await Promise.all([
        policyRes.json(),
        stmtRes.json(),
      ])) as [PolicyOverviewResponse, StatementsResponse];

      setPolicy(policyJson);
      setStatements(stmtJson);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "डेटा लोड करने में समस्या आई।");
    } finally {
      setLoading(false);
    }
  }, [page, typeFilter, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openEditModal(child: PolicyChildRow) {
    setEditingChild(child);
    setEditMatchPct(Number(child.matchCommPct).toString());
    setEditSessionPct(Number(child.sessionCommPct).toString());
    setEditCasinoPct(Number(child.casinoCommPct).toString());
    setEditCasinoCategory("");
    setEditReason("");
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!editingChild) return;
    setSavingPolicy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const cat = editCasinoCategory.trim().toUpperCase();
      if (cat) {
        const catRes = await fetch(`/api/v1/commissions/${editingChild.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            gameCategory: cat,
            casinoCommPct: editCasinoPct.trim(),
            reason: editReason.trim() || undefined,
          }),
        });
        const catJson = await catRes.json().catch(() => ({}));
        if (!catRes.ok) {
          throw new Error(catJson.error?.messageHiEn ?? catJson.messageHi ?? catJson.error?.message ?? "कैसीनो श्रेणी नीति अपडेट करने में त्रुटि हुई।");
        }
        setSuccessMsg(
          `@${editingChild.username} की ${cat} कैसीनो श्रेणी नीति अपडेट हुई (${editCasinoPct}%)।`
        );
      } else {
        const res = await fetch(`/api/v1/commissions/${editingChild.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            matchCommPct: editMatchPct.trim(),
            sessionCommPct: editSessionPct.trim(),
            casinoCommPct: editCasinoPct.trim(),
            reason: editReason.trim() || undefined,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error?.messageHiEn ?? json.messageHi ?? json.error?.message ?? "कमीशन नीति अपडेट करने में त्रुटि हुई।");
        }
        setSuccessMsg(
          `@${editingChild.username} की कमीशन नीति सफलतापूर्वक अपडेट हुई (मैच: ${editMatchPct}%, सेशन: ${editSessionPct}%, कैसीनो: ${editCasinoPct}%)।`
        );
      }
      setEditingChild(null);
      await loadData();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "कमीशन नीति सेव नहीं हो सकी।");
    } finally {
      setSavingPolicy(false);
    }
  }

  const summary = statements?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#06122E] flex items-center gap-2">
            <BadgePercent className="h-6 w-6 text-amber-600" />
            कमीशन प्रबंधन एवं विवरण
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            मैच कमीशन (हारने वाली बेट के शुद्ध नुकसान पर), सेशन कमीशन (सेटल सेशन बेट के दांव पर), और कैसीनो कमीशन (सभी सेटल कैसीनो बेट के टर्नओवर पर) का पृथक लेजर व नीति नियंत्रण।
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="self-start sm:self-auto inline-flex items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#06122E] hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          ताज़ा करें
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm border-l-4 border-l-amber-500">
          <p className="text-xs font-semibold text-slate-500">शुद्ध मैच कमीशन</p>
          <div className="mt-2 flex items-center gap-1.5 text-xl font-bold text-[#06122E]">
            <CoinIcon className="h-5 w-5" />
            <span>{formatCoins(summary?.actorMatchCommissionNet ?? "0.0000", 2)}</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">पात्र हारने वाली मैच बेट पर</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm border-l-4 border-l-emerald-500">
          <p className="text-xs font-semibold text-slate-500">शुद्ध सेशन कमीशन</p>
          <div className="mt-2 flex items-center gap-1.5 text-xl font-bold text-[#06122E]">
            <CoinIcon className="h-5 w-5" />
            <span>{formatCoins(summary?.actorSessionCommissionNet ?? "0.0000", 2)}</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">सभी सेटल सेशन बेट के दांव पर</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm border-l-4 border-l-purple-500">
          <p className="text-xs font-semibold text-slate-500">शुद्ध कैसीनो कमीशन</p>
          <div className="mt-2 flex items-center gap-1.5 text-xl font-bold text-[#06122E]">
            <CoinIcon className="h-5 w-5" />
            <span>{formatCoins(summary?.actorCasinoCommissionNet ?? "0.0000", 2)}</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">सभी सेटल कैसीनो टर्नओवर पर</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm border-l-4 border-l-blue-600">
          <p className="text-xs font-semibold text-slate-500">कुल शुद्ध कमीशन</p>
          <div className="mt-2 flex items-center gap-1.5 text-xl font-bold text-[#06122E]">
            <CoinIcon className="h-5 w-5" />
            <span>{formatCoins(summary?.actorTotalCommissionNet ?? "0.0000", 2)}</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">P&L से पूर्णतः पृथक खाता</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm border-l-4 border-l-slate-400">
          <p className="text-xs font-semibold text-slate-500">रिवर्स्ड सेटलमेंट</p>
          <div className="mt-2 text-xl font-bold text-[#06122E]">
            {summary?.reversedSettlementCount ?? 0}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">अपेंड-ओनली लेजर रिवर्सल</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("statements")}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            activeTab === "statements"
              ? "bg-[#06122E] text-white"
              : "bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          कमीशन विवरण
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("policy")}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            activeTab === "policy"
              ? "bg-[#06122E] text-white"
              : "bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          कमीशन नीति प्रबंधन
        </button>
      </div>

      {activeTab === "statements" ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  <Filter className="inline h-3.5 w-3.5 mr-1" />
                  कमीशन श्रेणी
                </label>
                <select
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#06122E]"
                  value={typeFilter}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                    setTypeFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">सभी श्रेणियाँ</option>
                  <option value="MATCH">मैच कमीशन</option>
                  <option value="SESSION">सेशन कमीशन</option>
                  <option value="CASINO">कैसीनो कमीशन</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  प्रोसेसिंग स्थिति
                </label>
                <select
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#06122E]"
                  value={statusFilter}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">सभी स्थितियाँ</option>
                  <option value="POSTED">पोस्टेड</option>
                  <option value="ZERO_NOOP">शून्य</option>
                  <option value="REVERSED">रिवर्स्ड</option>
                </select>
              </div>
            </div>

            <p className="text-xs text-slate-500">
              कुल रिकॉर्ड: <span className="font-semibold">{statements?.pagination.total ?? 0}</span>
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">श्रेणी व सेटलमेंट ID</th>
                  <th className="px-3 py-2.5 text-left font-semibold">बेट एवं प्लेयर</th>
                  <th className="px-3 py-2.5 text-left font-semibold">मार्केट / सेशन</th>
                  <th className="px-3 py-2.5 text-right font-semibold">आधार राशि</th>
                  <th className="px-3 py-2.5 text-left font-semibold">लाभार्थी विवरण (% व राशि)</th>
                  <th className="px-3 py-2.5 text-left font-semibold">स्थिति व रिवर्सल इतिहास</th>
                  <th className="px-3 py-2.5 text-left font-semibold">दिनांक व समय</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      कमीशन विवरण लोड हो रहा है...
                    </td>
                  </tr>
                ) : !statements || statements.items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      चयनित फ़िल्टर के लिए कोई कमीशन सेटलमेंट रिकॉर्ड नहीं मिला।
                    </td>
                  </tr>
                ) : (
                  statements.items.map((item) => {
                    const st = STATUS_LABELS_HI[item.status] ?? {
                      label: item.status,
                      variant: "warning" as const,
                    };
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-3 py-2.5">
                          <Badge variant={item.commissionType === "MATCH" ? "warning" : "success"}>
                            {item.commissionType === "MATCH"
                              ? "मैच कमीशन"
                              : item.commissionType === "SESSION"
                                ? "सेशन कमीशन"
                                : "कैसीनो कमीशन"}
                          </Badge>
                          <p className="mt-1 font-mono text-[11px] text-slate-700">{item.settlementRef}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-mono font-semibold text-slate-800">{item.bet.betRef}</p>
                          <p className="text-slate-600">@{item.bet.player.username}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-800">{item.bet.market.eventName}</p>
                          <p className="text-slate-500">दांव: {formatCoins(item.bet.stake, 2)} Coins</p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-800">
                          {formatCoins(item.basisAmount, 2)} Coins
                        </td>
                        <td className="px-3 py-2.5">
                          {item.distributions.length === 0 ? (
                            <span className="text-slate-400">कोई वितरण नहीं</span>
                          ) : (
                            <ul className="space-y-1">
                              {item.distributions.map((d) => (
                                <li key={d.id} className="flex items-center justify-between gap-2">
                                  <span>
                                    <span className="font-semibold">{ROLE_LABELS_HI[d.role]}</span> (@{d.beneficiaryUsername})
                                  </span>
                                  <span className="font-mono">
                                    {Number(d.ratePct).toFixed(2)}% →{" "}
                                    <span
                                      className={
                                        Number(d.commissionAmount) < 0
                                          ? "text-red-700 font-semibold"
                                          : "text-emerald-700 font-semibold"
                                      }
                                    >
                                      {formatCoins(d.commissionAmount, 2)} Coins
                                    </span>
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge variant={st.variant}>{st.label}</Badge>
                          {item.financialTransaction?.reversedByTransaction ? (
                            <p className="mt-1 text-[11px] text-red-700 font-mono">
                              रिवर्सल: {item.financialTransaction.reversedByTransaction.transactionRef}
                            </p>
                          ) : (
                            <p className="mt-1 text-[11px] text-slate-400">कोई रिवर्सल नहीं</p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                          {formatTimestampIST(item.settledAt)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {statements && statements.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#06122E] disabled:opacity-50"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                पिछला पृष्ठ
              </button>
              <span className="text-xs text-slate-600">
                पृष्ठ {statements.pagination.page} / {statements.pagination.totalPages}
              </span>
              <button
                type="button"
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#06122E] disabled:opacity-50"
                disabled={page >= statements.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                अगला पृष्ठ
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {policy && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-base font-bold text-[#06122E] mb-3">
                आपकी कमीशन आवंटन सीमा ({ROLE_LABELS_HI[actorRole]})
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">मैच कमीशन पूल</p>
                  <p className="mt-1 text-sm text-slate-800">
                    प्राप्त सीमा: <strong>{Number(policy.actor.matchCommCapPct).toFixed(2)}%</strong> ·
                    आवंटित: <strong>{Number(policy.actor.matchAllocatedPct).toFixed(2)}%</strong> ·
                    शेष उपलब्ध: <strong className="text-emerald-700">{Number(policy.actor.matchRemainingPct).toFixed(2)}%</strong>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">सेशन कमीशन पूल</p>
                  <p className="mt-1 text-sm text-slate-800">
                    प्राप्त सीमा: <strong>{Number(policy.actor.sessionCommCapPct).toFixed(2)}%</strong> ·
                    आवंटित: <strong>{Number(policy.actor.sessionAllocatedPct).toFixed(2)}%</strong> ·
                    शेष उपलब्ध: <strong className="text-emerald-700">{Number(policy.actor.sessionRemainingPct).toFixed(2)}%</strong>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-600">कैसीनो कमीशन पूल (डिफ़ॉल्ट)</p>
                  <p className="mt-1 text-sm text-slate-800">
                    प्राप्त सीमा: <strong>{Number(policy.actor.casinoCommCapPct).toFixed(2)}%</strong> ·
                    आवंटित: <strong>{Number(policy.actor.casinoAllocatedPct).toFixed(2)}%</strong> ·
                    शेष उपलब्ध: <strong className="text-emerald-700">{Number(policy.actor.casinoRemainingPct).toFixed(2)}%</strong>
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-base font-bold text-[#06122E] mb-3">डायरेक्ट डाउनलाइन कमीशन नीति</h2>
            {actorRole === "AGENT" ? (
              <p className="text-sm text-slate-600">
                एजेंट के अधीन सभी खिलाड़ी (PLAYER) खातों का कमीशन 0.00% पर स्थिर रहता है।
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">खाता</th>
                      <th className="px-3 py-2 text-left font-semibold">भूमिका</th>
                      <th className="px-3 py-2 text-right font-semibold">मैच कमीशन %</th>
                      <th className="px-3 py-2 text-right font-semibold">सेशन कमीशन %</th>
                      <th className="px-3 py-2 text-right font-semibold">कैसीनो कमीशन %</th>
                      <th className="px-3 py-2 text-right font-semibold">कार्रवाई</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {!policy || policy.directChildren.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                          कोई डायरेक्ट चाइल्ड खाता नहीं मिला।
                        </td>
                      </tr>
                    ) : (
                      policy.directChildren.map((child) => (
                        <tr key={child.id}>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-slate-800">{child.fullName}</p>
                            <p className="text-slate-500">@{child.username}</p>
                          </td>
                          <td className="px-3 py-2.5">{ROLE_LABELS_HI[child.role]}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold">
                            {Number(child.matchCommPct).toFixed(2)}%
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold">
                            {Number(child.sessionCommPct).toFixed(2)}%
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold">
                            <div>{Number(child.casinoCommPct).toFixed(2)}%</div>
                            {child.casinoCategoryConfigs && child.casinoCategoryConfigs.length > 0 && (
                              <div className="mt-1 space-y-0.5 text-[10px] text-purple-700">
                                {child.casinoCategoryConfigs.map((cfg) => (
                                  <div key={cfg.id}>
                                    {cfg.gameCategory}: {Number(cfg.casinoCommPct).toFixed(2)}%
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {child.canEdit ? (
                              <button
                                type="button"
                                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#06122E] hover:bg-slate-50"
                                onClick={() => openEditModal(child)}
                              >
                                नीति बदलें
                              </button>
                            ) : (
                              <span className="text-slate-400">स्थिर (0%)</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingChild && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 p-6 bg-white shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-[#06122E]">
              कमीशन नीति अपडेट करें (@{editingChild.username})
            </h3>
            <p className="text-xs text-slate-600">
              नया प्रतिशत आपकी शेष पूल क्षमता के भीतर होना चाहिए और केवल नई बेट्स पर लागू होगा (चल रही बेट्स प्लेसमेंट स्नैपशॉट का उपयोग करेंगी)।
            </p>
            <form onSubmit={handleSavePolicy} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  मैच कमीशन % (0 – 100)
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={editMatchPct}
                  onChange={(e) => setEditMatchPct(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  सेशन कमीशन % (0 – 100)
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={editSessionPct}
                  onChange={(e) => setEditSessionPct(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  कैसीनो कमीशन % (0 – 100)
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={editCasinoPct}
                  onChange={(e) => setEditCasinoPct(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  कैसीनो गेम श्रेणी (वैकल्पिक — खाली छोड़ने पर डिफ़ॉल्ट अपडेट होगा)
                </label>
                <Input
                  type="text"
                  maxLength={64}
                  value={editCasinoCategory}
                  onChange={(e) => setEditCasinoCategory(e.target.value)}
                  placeholder="उदा. LIVE_CASINO, TEEN_PATTI, ROULETTE"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  कारण (वैकल्पिक)
                </label>
                <Input
                  type="text"
                  maxLength={300}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="उदा. नया सीज़न कमीशन अनुबंध"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#06122E] hover:bg-slate-50 disabled:opacity-50"
                  onClick={() => setEditingChild(null)}
                  disabled={savingPolicy}
                >
                  रद्द करें
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#06122E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1f4a] disabled:opacity-50"
                  disabled={savingPolicy}
                >
                  {savingPolicy ? "सेव हो रहा है..." : "पुष्टि करें और सेव करें"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
