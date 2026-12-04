"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { UserRole } from "@prisma/client";
import { AlertTriangle, CheckCircle2, History, Lock, Percent, ShieldAlert } from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { formatTimestampIST } from "@/components/finance/format-helpers";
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
  maxDownlineGrantedPct: string;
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
  beforeState: { targetUsername?: string; plSharePct?: string } | null;
  afterState: { targetUsername?: string; plSharePct?: string; reason?: string | null } | null;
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
  const maxLimitNum = Number(actor.maxAllocationLimitPct);
  const parsedInputNum = Number(newPctInput);
  const minDownlineNum = editingChild ? Number(editingChild.maxDownlineGrantedPct) : 0;

  let inlineLimitWarning: string | null = null;
  if (editingChild && newPctInput.trim() !== "" && !Number.isNaN(parsedInputNum)) {
    if (parsedInputNum < 0 || parsedInputNum > 100) {
      inlineLimitWarning = isHi
        ? "प्रतिशत 0.00% से 100.00% के बीच होना चाहिए।"
        : "Percentage must be between 0.00% and 100.00%.";
    } else if (parsedInputNum > maxLimitNum) {
      inlineLimitWarning = isHi
        ? `चेतावनी: ${parsedInputNum.toFixed(2)}% आपकी अधिकतम सीमा (${actor.maxAllocationLimitPct}%) से अधिक है — सर्वर इसे अस्वीकार करेगा।`
        : `Exceeds your granted cap: ${parsedInputNum.toFixed(2)}% > max allocation limit ${actor.maxAllocationLimitPct}%.`;
    } else if (parsedInputNum < minDownlineNum) {
      inlineLimitWarning = isHi
        ? `चेतावनी: ${parsedInputNum.toFixed(2)}% डाउनलाइन द्वारा पहले से दिए गए ${editingChild.maxDownlineGrantedPct}% से कम है।`
        : `Below downline minimum: child already granted ${editingChild.maxDownlineGrantedPct}% downstream.`;
    }
  }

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
              ? "रोल पदानुक्रम: Master Admin → Master → Super Agent → Agent → Client"
              : "Hierarchy: Master Admin → Master → Super Agent → Agent → Client"}
          </p>
        </div>
        <Badge variant="warning">
          {isHi ? "Settlement Payout Pending Confirmation" : "Settlement Payout Pending Confirmation"}
        </Badge>
      </div>

      {/* Policy & Parent-Control Rules Banner */}
      <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 text-xs font-semibold text-[#06122E] space-y-2">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">
              {isHi
                ? "Parent-Controlled Cap मॉडल सक्रिय — आप केवल अपने डायरेक्ट चाइल्ड का हिस्सा सेट कर सकते हैं"
                : "Parent-Controlled Cap Model Active — Strictly Enforced on Backend"}
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 font-medium">
              <li>
                {isHi
                  ? "कोई भी यूज़र अपना खुद का दिया गया P&L प्रतिशत नहीं बदल या बढ़ा सकता।"
                  : "A user cannot edit or increase their own parent-granted P&L percentage."}
              </li>
              <li>
                {isHi
                  ? "आप केवल अपने सीधे डायरेक्ट चाइल्ड का प्रतिशत अपनी सीमा के भीतर सेट कर सकते हैं (Child % ≤ Parent %)। Client/Player 0% पर स्थिर है।"
                  : "You can edit only direct children strictly within your granted cap (Child % ≤ Parent %). Client accounts remain fixed at 0%."}
              </li>
              <li>{policyMetadata.multiChildNote}</li>
            </ul>
          </div>
        </div>
      </div>

      {saveSuccess && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{saveSuccess}</span>
        </div>
      )}

      {/* Actor Effective Summary */}
      <div className="grid gap-4 sm:grid-cols-3">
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
              {isHi ? "My Maximum Allocation Limit / अधिकतम सीमा" : "My Maximum Allocation Limit"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p data-testid="actor-max-allocation-limit" className="text-3xl font-black tabular-nums text-[#0D47A1]">
              {actor.maxAllocationLimitPct}%
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {actor.targetChildRole
                ? `${isHi ? "Direct tier:" : "Direct tier:"} ${dict.roles[actor.targetChildRole]}`
                : "No downline tier"}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {actor.canConfigureDirectChildren
                ? isHi
                  ? `आप किसी डायरेक्ट चाइल्ड को 0.00% से ${actor.maxAllocationLimitPct}% तक दे सकते हैं`
                  : `Assign 0.00% to ${actor.maxAllocationLimitPct}% per direct child`
                : isHi
                  ? "Client/Player का हिस्सा नीति के तहत 0% पर स्थिर है (रीड-ओनली)।"
                  : "Clients are fixed at 0% under current policy (read-only view)."}
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-emerald-600">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase text-slate-600">
              {isHi ? "Direct Child Accounts / सीधे चाइल्ड" : "Direct Child Accounts"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p data-testid="direct-children-count" className="text-3xl font-black tabular-nums text-[#06122E]">
              {children.length}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {isHi
                ? "हर बदलाव ऑडिट लॉग व वर्जन इतिहास में सेव होता है"
                : "Versioned history + Request ID audit trail recorded"}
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
                ? `अधिकतम एलोकेशन सीमा: ${actor.maxAllocationLimitPct}%। कोई चाइल्ड अपनी सीमा से अधिक या अपने डाउनलाइन द्वारा दिए गए हिस्से से कम नहीं पा सकता।`
                : `Maximum allocation limit: ${actor.maxAllocationLimitPct}%. Each child must remain within 0% – ${actor.maxAllocationLimitPct}% and ≥ downline commitments.`
              : isHi
                ? "Agent के अंतर्गत Client खाते 0.00% पर रीड-ओनली हैं।"
                : "Direct Client accounts remain read-only at 0.00% under current policy."}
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
                        <span className="block text-[11px] text-slate-500">Downline Granted Cap</span>
                        <span className="font-bold">{child.maxDownlineGrantedPct}%</span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-slate-500">Remaining / Edge Diff.</span>
                        <span className="font-bold">{child.unallocatedFromActorPct}%</span>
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
                      <th className="px-4 py-3">Min (Downline Cap)</th>
                      <th className="px-4 py-3">Remaining Edge Diff.</th>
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
                          {child.maxDownlineGrantedPct}%
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums text-slate-600">
                          {child.unallocatedFromActorPct}%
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-black text-[#06122E]">
              {isHi
                ? `@${editingChild.username} का P&L शेयर बदलें`
                : `Configure P&L Share for @${editingChild.username}`}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              {isHi
                ? `मान्य सीमा: ${editingChild.maxDownlineGrantedPct}% (डाउनलाइन) से ${actor.maxAllocationLimitPct}% (आपकी अधिकतम सीमा)`
                : `Allowed range: ${editingChild.maxDownlineGrantedPct}% (downline commitments) to ${actor.maxAllocationLimitPct}% (your max allocation limit).`}
            </p>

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
