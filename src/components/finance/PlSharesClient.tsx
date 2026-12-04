"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { UserRole } from "@prisma/client";
import { AlertTriangle, CheckCircle2, History, Lock, Percent, ShieldAlert } from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { formatTimestampIST } from "@/components/finance/format-helpers";
import { Decimal } from "@/lib/decimal";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

interface ChildPlItem {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  status: string;
  plSharePct: string;
  plSharePctExact: string;
  totalDownlineAllocatedPct: string;
  maxDownlineGrantedPct: string;
  otherChildrenAllocatedPct: string;
  maxPermittedPct: string;
  maxPermittedPctExact: string;
  unallocatedFromActorPct: string;
  lastUpdatedAt: string;
  configuredBy: { id: string; username: string; role: string } | null;
  isConfigurable: boolean;
}

interface PlAuditItem {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  actor: { id: string | null; username: string; role: string | null };
  targetId: string | null;
  beforeState: {
    targetUsername?: string;
    plSharePct?: string;
    previousAggregateAllocatedPct?: string;
  } | null;
  afterState: {
    targetUsername?: string;
    plSharePct?: string;
    previousAggregateAllocatedPct?: string;
    newAggregateAllocatedPct?: string;
    remainingCapacityPct?: string;
    reason?: string | null;
  } | null;
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

interface PlOverviewPayload {
  actor: {
    userId: string;
    username: string;
    role: UserRole;
    effectivePlSharePct: string;
    effectivePlSharePctExact: string;
    myGrantedPlSharePct: string;
    totalAllocatedToChildrenPct: string;
    totalAllocatedToChildrenPctExact: string;
    remainingAllocationCapacityPct: string;
    remainingAllocationCapacitySignedPct: string;
    isOverAllocated: boolean;
    excessAllocatedPct: string;
    allocationStatus: "AVAILABLE" | "FULLY_ALLOCATED" | "OVER_ALLOCATED" | "READ_ONLY";
    maxAllocationLimitPct: string;
    canSelfEdit: boolean;
    canConfigureDirectChildren: boolean;
    targetChildRole: UserRole | null;
  };
  children: ChildPlItem[];
  recentAuditLogs: PlAuditItem[];
  policyMetadata: {
    settlementFormulaStatus: string;
    settlementExecutionActive: boolean;
    hardcodedDefaultsRemoved: boolean;
    clientShareSupported: boolean;
    model: string;
    multiChildSemantics: string;
    multiChildNote: string;
    note: string;
  };
}

export function PlSharesClient({ locale }: { locale: AppLocale }) {
  const isHi = locale !== "en";
  const dict = dictionaries[locale];

  const [data, setData] = useState<PlOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingChild, setEditingChild] = useState<ChildPlItem | null>(null);
  const [newPctInput, setNewPctInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/shares", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to load P&L configuration");
        return;
      }
      setData(json as PlOverviewPayload);
    } catch {
      setError(isHi ? "P&L कॉन्फ़िगरेशन लोड करने में नेटवर्क त्रुटि।" : "Network error loading P&L shares.");
    } finally {
      setLoading(false);
    }
  }, [isHi]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openEditModal(child: ChildPlItem) {
    setEditingChild(child);
    setNewPctInput(child.plSharePct);
    setReasonInput("");
    setSaveError(null);
  }

  async function handleSaveShare(e: React.FormEvent) {
    e.preventDefault();
    if (!editingChild) return;

    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      const res = await fetch(`/api/v1/shares/${editingChild.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plSharePct: newPctInput.trim(),
          reason: reasonInput.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSaveError(json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to update P&L share");
        return;
      }
      setSaveSuccess(
        isHi
          ? `@${json.user.username} का P&L शेयर ${json.previousPlSharePct}% से ${json.plSharePct}% पर अपडेट हो गया।`
          : `Updated @${json.user.username} P&L share from ${json.previousPlSharePct}% to ${json.plSharePct}%.`
      );
      setEditingChild(null);
      await loadData();
    } catch {
      setSaveError(isHi ? "नेटवर्क त्रुटि।" : "Network error while saving.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <BrandLoader label={isHi ? "P&L शेयर नीति लोड हो रही है..." : "Loading P&L sharing policies..."} />;
  }

  if (error || !data) {
    return (
      <Card>
        <CardContent className="p-6 text-sm font-semibold text-red-700">
          {error ?? "Unable to load P&L configuration."}
        </CardContent>
      </Card>
    );
  }

  const { actor, children, recentAuditLogs, policyMetadata } = data;

  let inlineLimitWarning: string | null = null;
  if (editingChild && newPctInput.trim() !== "") {
    try {
      const inputDec = new Decimal(newPctInput.trim());
      const maxPermittedDec = new Decimal(editingChild.maxPermittedPctExact);
      const minDownlineDec = new Decimal(editingChild.totalDownlineAllocatedPct);
      const currentChildDec = new Decimal(editingChild.plSharePctExact);
      const isAllowedRemediationReduction =
        actor.isOverAllocated && inputDec.lt(currentChildDec) && inputDec.gte(0);

      if (!inputDec.isFinite() || inputDec.lt(0) || inputDec.gt(100)) {
        inlineLimitWarning = isHi
          ? "प्रतिशत 0.00% से 100.00% के बीच होना चाहिए।"
          : "Percentage must be between 0.00% and 100.00%.";
      } else if (inputDec.gt(maxPermittedDec) && !isAllowedRemediationReduction) {
        inlineLimitWarning = isHi
          ? `चेतावनी: ${inputDec.toFixed(2)}% उपलब्ध एलोकेशन क्षमता (${editingChild.maxPermittedPct}%) से अधिक है — सर्वर इसे अस्वीकार करेगा।`
          : `Exceeds cumulative cap: ${inputDec.toFixed(2)}% > available allocation ${editingChild.maxPermittedPct}% (other children: ${editingChild.otherChildrenAllocatedPct}%).`;
      } else if (inputDec.lt(minDownlineDec)) {
        inlineLimitWarning = isHi
          ? `चेतावनी: ${inputDec.toFixed(2)}% इस चाइल्ड के डाउनलाइन के कुल आवंटन (${editingChild.totalDownlineAllocatedPct}%) से कम है।`
          : `Below downline commitments: active children hold a combined ${editingChild.totalDownlineAllocatedPct}%.`;
      }
    } catch {
      inlineLimitWarning = isHi ? "अमान्य दशमलव संख्या।" : "Invalid decimal percentage.";
    }
  }

  const statusBadgeVariant =
    actor.allocationStatus === "OVER_ALLOCATED"
      ? "warning"
      : actor.allocationStatus === "FULLY_ALLOCATED"
        ? "default"
        : "success";

  const statusBadgeLabel =
    actor.allocationStatus === "OVER_ALLOCATED"
      ? isHi
        ? `Over-Allocated (+${actor.excessAllocatedPct}%)`
        : `Over-Allocated (+${actor.excessAllocatedPct}%)`
      : actor.allocationStatus === "FULLY_ALLOCATED"
        ? isHi
          ? "Fully Allocated (100% Pool Used)"
          : "Fully Allocated (0.00% Remaining)"
        : actor.allocationStatus === "READ_ONLY"
          ? "Read-Only (Player = 0%)"
          : isHi
            ? `Available (${actor.remainingAllocationCapacityPct}% Free)`
            : `Available (${actor.remainingAllocationCapacityPct}% Free)`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-[#06122E]">
            <Percent className="h-6 w-6 text-amber-600" />
            {isHi ? "Parent-Controlled P&L Sharing / P&L शेयर सेटिंग्स" : "Parent-Controlled P&L Share Allocation"}
          </h1>
          <p className="text-sm text-slate-600">
            {isHi
              ? "रोल पदानुक्रम: Master Admin → Master → Super Agent → Agent → Player"
              : "Hierarchy: Master Admin → Master → Super Agent → Agent → Player"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success">
            {isHi ? "Differential P&L Settlement Active" : "Differential P&L Settlement Active"}
          </Badge>
          <Link
            href="/pl-settlements"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-blue-300 bg-blue-50 px-3 text-xs font-extrabold text-[#0D47A1] hover:bg-blue-100"
          >
            {isHi ? "P&L Settlements & Reports →" : "P&L Settlements & Reports →"}
          </Link>
        </div>
      </div>

      {/* Policy & Parent-Control Rules Banner */}
      <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 text-xs font-semibold text-[#06122E] space-y-2">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" />
          <div className="space-y-1">
              <p className="font-bold">
              {isHi
                ? "Cumulative Downline Cap मॉडल सक्रिय — सभी डायरेक्ट चाइल्ड का कुल योग आपकी सीमा से अधिक नहीं हो सकता"
                : "Cumulative Downline Allocation Cap Active — Shared Parent Pool Enforced"}
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 font-medium">
              <li>
                {isHi
                  ? "कोई भी यूज़र अपना खुद का दिया गया P&L प्रतिशत नहीं बदल या बढ़ा सकता।"
                  : "A user cannot edit or increase their own parent-granted P&L percentage."}
              </li>
              <li>
                {isHi
                  ? "सभी सक्रिय डायरेक्ट चाइल्ड का कुल योग (SUM) ≤ आपका Granted P&L % होना आवश्यक है। Player 0% पर स्थिर है।"
                  : "Total Direct Child Allocation = SUM(all active direct children) ≤ Parent Effective Granted %. Player accounts remain fixed at 0%."}
              </li>
              <li>{policyMetadata.multiChildNote}</li>
            </ul>
          </div>
        </div>
      </div>

      {actor.isOverAllocated && (
        <div
          data-testid="pl-over-allocated-banner"
          className="flex items-start gap-2.5 rounded-2xl border border-red-300 bg-red-50 p-4 text-xs font-semibold text-red-900"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-700 mt-0.5" />
          <div>
            <p className="font-bold">
              {isHi
                ? `Legacy Exception Alert: कुल आवंटन (${actor.totalAllocatedToChildrenPct}%) आपकी सीमा (${actor.myGrantedPlSharePct}%) से ${actor.excessAllocatedPct}% अधिक है`
                : `Aggregate Allocation Exception: Allocated (${actor.totalAllocatedToChildrenPct}%) exceeds your granted cap (${actor.myGrantedPlSharePct}%) by ${actor.excessAllocatedPct}%`}
            </p>
            <p className="mt-0.5 text-red-800">
              {isHi
                ? "कोई ऑटोमैटिक कटौती नहीं की गई है। नए पॉजिटिव आवंटन ब्लॉक हैं; कृपया पहले डाउनलाइन प्रतिशत कम करें।"
                : "No automatic reductions were performed. Positive increases are blocked until downline allocations are reduced within your granted pool."}
            </p>
          </div>
        </div>
      )}

      {saveSuccess && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{saveSuccess}</span>
        </div>
      )}

      {/* Actor Cumulative Pool Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-t-4 border-t-amber-500">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-bold uppercase text-slate-600">
              {isHi ? "My Granted P&L Percentage / मेरा मिला प्रतिशत" : "My Granted P&L Percentage"}
            </CardTitle>
            <Lock className="h-4 w-4 text-amber-600" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <p data-testid="actor-pl-share" className="text-3xl font-black tabular-nums text-[#06122E]">
              {actor.myGrantedPlSharePct}%
            </p>
            <p className="mt-1 text-xs text-slate-500">
              @{actor.username} ({dict.roles[actor.role]})
            </p>
            <p data-testid="self-edit-locked-note" className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-amber-800">
              <Lock className="h-3 w-3" />
              {actor.role === "MASTER_ADMIN"
                ? isHi
                  ? "Root Authority (100% Ceiling)"
                  : "Root Authority (100.00% Ceiling)"
                : isHi
                  ? "Parent-Controlled (स्वयं एडिट नहीं हो सकता)"
                  : "Parent-Controlled (Cannot Edit Own %)"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-[#0D47A1]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase text-slate-600">
              {isHi ? "Total Allocated to Direct Children" : "Total Allocated to Direct Children"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p data-testid="actor-total-allocated" className="text-3xl font-black tabular-nums text-[#0D47A1]">
              {actor.totalAllocatedToChildrenPct}%
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Max Pool:{" "}
              <span data-testid="actor-max-allocation-limit" className="font-bold">
                {actor.maxAllocationLimitPct}%
              </span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {actor.targetChildRole
                ? `SUM across direct ${dict.roles[actor.targetChildRole]} accounts`
                : "No downline tier"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase text-slate-600">
              {isHi ? "Remaining Allocation Capacity / शेष क्षमता" : "Remaining Allocation Capacity"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              data-testid="actor-remaining-capacity"
              className={`text-3xl font-black tabular-nums ${
                actor.isOverAllocated ? "text-red-700" : "text-emerald-700"
              }`}
            >
              {actor.remainingAllocationCapacitySignedPct}%
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Granted {actor.maxAllocationLimitPct}% − Allocated {actor.totalAllocatedToChildrenPct}%
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {actor.canConfigureDirectChildren
                ? isHi
                  ? `नए चाइल्ड के लिए उपलब्ध पूल: ${actor.remainingAllocationCapacityPct}%`
                  : `Available pool for new allocations: ${actor.remainingAllocationCapacityPct}%`
                : isHi
                  ? "Player का हिस्सा नीति के तहत 0% पर स्थिर है।"
                  : "Players remain fixed at 0.00% under current policy."}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-slate-700">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase text-slate-600">
              {isHi ? "Direct Children & Pool Status" : "Direct Children & Pool Status"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p data-testid="direct-children-count" className="text-3xl font-black tabular-nums text-[#06122E]">
              {children.length}
            </p>
            <div className="mt-2">
              <Badge variant={statusBadgeVariant} data-testid="allocation-status-badge">
                {statusBadgeLabel}
              </Badge>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {isHi
                ? "हर बदलाव ऑडिट लॉग व वर्जन इतिहास में सेव होता है"
                : "Versioned entitlements + Request ID audit trail"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Direct Children P&L Config Table / Mobile Cards */}
      <Card>
        <CardHeader>
          <CardTitle>
            {isHi ? "Direct Child Accounts & Granted Percentages" : "Direct Child Accounts & Granted P&L Percentages"}
          </CardTitle>
          <CardDescription>
            {actor.canConfigureDirectChildren
              ? isHi
                ? `पूल सीमा: ${actor.maxAllocationLimitPct}% • कुल आवंटित: ${actor.totalAllocatedToChildrenPct}% • शेष: ${actor.remainingAllocationCapacitySignedPct}%।`
                : `Pool cap: ${actor.maxAllocationLimitPct}% • Total Allocated: ${actor.totalAllocatedToChildrenPct}% • Remaining: ${actor.remainingAllocationCapacitySignedPct}%.`
              : isHi
                ? "Agent के अंतर्गत Player खाते 0.00% पर रीड-ओनली हैं।"
                : "Direct Player accounts remain read-only at 0.00% under current policy."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {children.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              {isHi ? "अभी कोई डायरेक्ट चाइल्ड अकाउंट नहीं है।" : "No active direct child accounts found."}
            </p>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {children.map((child) => (
                  <div
                    key={child.id}
                    data-testid={`pl-child-card-${child.username}`}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#06122E]">{child.fullName}</p>
                        <p className="text-xs text-slate-500">
                          @{child.username} • {dict.roles[child.role]}
                        </p>
                      </div>
                      <Badge variant="success">{child.plSharePct}%</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                      <div>
                        <span className="block text-[11px] text-slate-500">Downline Total (Min Cap)</span>
                        <span className="font-bold">{child.totalDownlineAllocatedPct}%</span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-slate-500">Max Permitted Now</span>
                        <span className="font-bold">{child.maxPermittedPct}%</span>
                      </div>
                    </div>
                    {actor.canConfigureDirectChildren && child.isConfigurable ? (
                      <Button
                        size="sm"
                        variant="gold"
                        className="w-full"
                        onClick={() => openEditModal(child)}
                      >
                        {isHi ? "Edit Share % / शेयर बदलें" : "Edit P&L Share %"}
                      </Button>
                    ) : (
                      <p className="text-[11px] font-semibold text-slate-500">
                        Fixed 0.00% (No Edit Access)
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Direct Child Account</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Granted P&amp;L %</th>
                      <th className="px-4 py-3">Downline Total (Min)</th>
                      <th className="px-4 py-3">Max Permitted Now</th>
                      <th className="px-4 py-3">Last Updated</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {children.map((child) => (
                      <tr key={child.id} data-testid={`pl-child-row-${child.username}`}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#06122E]">{child.fullName}</p>
                          <p className="text-xs text-slate-500">@{child.username}</p>
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold">{dict.roles[child.role]}</td>
                        <td className="px-4 py-3 font-black tabular-nums text-[#0D47A1]">
                          {child.plSharePct}%
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums text-slate-600">
                          {child.totalDownlineAllocatedPct}%
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold tabular-nums text-emerald-700">
                          {child.maxPermittedPct}%
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <p>{formatTimestampIST(child.lastUpdatedAt)}</p>
                          {child.configuredBy && (
                            <p className="text-[11px] text-slate-500">by @{child.configuredBy.username}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {actor.canConfigureDirectChildren && child.isConfigurable ? (
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid={`edit-pl-${child.username}`}
                              onClick={() => openEditModal(child)}
                            >
                              {isHi ? "Edit Share %" : "Configure %"}
                            </Button>
                          ) : (
                            <span className="text-xs text-slate-400">Fixed 0.00%</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Audit Trail */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-[#0D47A1]" />
            {isHi ? "P&L Share Change Audit Trail / बदलाव इतिहास" : "P&L Share Change Audit Trail"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {recentAuditLogs.length === 0 ? (
            <p className="py-4 text-sm text-slate-500">
              {isHi ? "अभी तक कोई P&L शेयर बदलाव दर्ज नहीं हुआ है।" : "No P&L configuration changes recorded yet."}
            </p>
          ) : (
            <div className="space-y-2">
              {recentAuditLogs.map((log) => (
                <div
                  key={log.id}
                  data-testid="pl-audit-row"
                  className="flex flex-col gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-0.5">
                    <div>
                      <span className="font-bold text-[#06122E]">@{log.actor.username}</span>{" "}
                      <span className="text-[11px] text-slate-500">({log.actorRole ?? log.actor.role})</span>{" "}
                      updated{" "}
                      <span className="font-bold text-[#0D47A1]">
                        @{log.afterState?.targetUsername ?? log.targetId}
                      </span>
                      :{" "}
                      <span className="font-mono font-bold">
                        {Number(log.beforeState?.plSharePct ?? 0).toFixed(2)}% →{" "}
                        {Number(log.afterState?.plSharePct ?? 0).toFixed(2)}%
                      </span>
                      {log.afterState?.newAggregateAllocatedPct ? (
                        <span className="ml-2 text-[11px] font-semibold text-slate-600">
                          [Agg: {Number(log.afterState.previousAggregateAllocatedPct ?? 0).toFixed(2)}% →{" "}
                          {Number(log.afterState.newAggregateAllocatedPct).toFixed(2)}% • Rem:{" "}
                          {Number(log.afterState.remainingCapacityPct ?? 0).toFixed(2)}%]
                        </span>
                      ) : null}
                      {log.afterState?.reason ? (
                        <span className="ml-2 text-slate-600">({log.afterState.reason})</span>
                      ) : null}
                    </div>
                    {log.requestId && (
                      <p className="text-[10px] font-mono text-slate-400">Req: {log.requestId}</p>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 shrink-0">{formatTimestampIST(log.createdAt)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Edit Modal */}
      {editingChild && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="pl-edit-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-black text-[#06122E]">
              {isHi
                ? `@${editingChild.username} का P&L शेयर बदलें`
                : `Configure P&L Share for @${editingChild.username}`}
            </h2>
            <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Available allocation:</span>
                <span data-testid="pl-modal-available-allocation" className="font-black text-emerald-700">
                  {editingChild.maxPermittedPct}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Maximum permitted value:</span>
                <span data-testid="pl-modal-max-permitted" className="font-black text-[#0D47A1]">
                  {editingChild.maxPermittedPct}%
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>Downline commitments (minimum):</span>
                <span data-testid="pl-modal-downline-min" className="font-semibold">
                  {editingChild.totalDownlineAllocatedPct}%
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>Other direct children allocated:</span>
                <span>{editingChild.otherChildrenAllocatedPct}%</span>
              </div>
            </div>

            {inlineLimitWarning && (
              <div
                data-testid="pl-inline-limit-warning"
                className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span>{inlineLimitWarning}</span>
              </div>
            )}

            {saveError && (
              <div
                data-testid="pl-save-error"
                className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            <form onSubmit={handleSaveShare} className="mt-4 space-y-4">
              <div>
                <Label htmlFor="pl-pct-input">P&amp;L Share Percentage (%)</Label>
                <Input
                  id="pl-pct-input"
                  data-testid="pl-pct-input"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  required
                  value={newPctInput}
                  onChange={(e) => setNewPctInput(e.target.value)}
                />
              </div>

              <div>
                <Label htmlFor="pl-reason-input">Reason / टिप्पणी (Optional)</Label>
                <Input
                  id="pl-reason-input"
                  data-testid="pl-reason-input"
                  maxLength={300}
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder="e.g. Parent allocation adjustment"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingChild(null)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="gold" disabled={saving} data-testid="pl-save-btn">
                  {saving ? "Saving..." : isHi ? "Save Policy / सेव करें" : "Save P&L Policy"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
