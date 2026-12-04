"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  RefreshCw,
  ShieldAlert,
  Users,
} from "lucide-react";
import type { WalletSummary } from "@/server/finance/wallet.service";
import { CoinAmount, CoinIcon } from "@/components/brand/CoinIcon";
import { CricketBallSvg, CricketBatsCrossedSvg } from "@/components/brand/CricketElements";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { formatCoins, formatCoinsWithUnit, formatTimestampIST } from "./format-helpers";

interface DirectChildAccount {
  id: string;
  username: string;
  fullName: string;
  role: string;
  status: string;
  availableBalance: string;
  exposureLocked: string;
  updatedAt: string;
}

interface AllocationHistoryItem {
  id: string;
  transactionId: string | null;
  transactionRef: string;
  transactionStatus: string;
  direction: "ALLOCATE" | "RECLAIM";
  amount: string;
  remarks: string | null;
  fromUser: { id: string; username: string; fullName: string; role: string };
  toUser: { id: string; username: string; fullName: string; role: string };
  createdAt: string;
}

const PRESET_AMOUNTS = ["1000", "5000", "10000", "50000"];

export function CoinAllocationClient({
  initialWallet,
  initialChildren,
  initialAllocations,
  initialTargetUserId,
  actorUserId,
  locale,
}: {
  initialWallet: WalletSummary;
  initialChildren: DirectChildAccount[];
  initialAllocations: AllocationHistoryItem[];
  initialTargetUserId?: string;
  actorUserId?: string;
  locale: "hi-en" | "en";
}) {
  const [wallet, setWallet] = useState<WalletSummary>(initialWallet);
  const [children, setChildren] = useState<DirectChildAccount[]>(initialChildren);
  const [allocations, setAllocations] = useState<AllocationHistoryItem[]>(initialAllocations);

  const viewerUserId = actorUserId ?? initialWallet.user.id;
  const targetUserIdDefault =
    initialTargetUserId && initialChildren.some((c) => c.id === initialTargetUserId)
      ? initialTargetUserId
      : initialChildren[0]?.id ?? "";
  const [targetUserId, setTargetUserId] = useState<string>(targetUserIdDefault);
  const direction = "ALLOCATE" as const;
  const [amountInput, setAmountInput] = useState<string>("");
  const [remarks, setRemarks] = useState<string>("");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [attemptKey, setAttemptKey] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successReceipt, setSuccessReceipt] = useState<{
    transactionId: string;
    transactionRef: string;
    amount: string;
    direction: string;
    targetUsername: string;
  } | null>(null);

  const isHi = locale !== "en";
  const selectedChild = children.find((c) => c.id === targetUserId) ?? null;

  const preview = useMemo(() => {
    const clean = amountInput.trim();
    if (!clean || !/^\d+(?:\.\d{1,4})?$/.test(clean) || !selectedChild) {
      return { validAmount: false, parsed: null, insufficient: false, inactive: false };
    }
    const amt = new Decimal(clean);
    if (amt.lte(0)) {
      return { validAmount: false, parsed: null, insufficient: false, inactive: false };
    }

    const parentBal = new Decimal(wallet.availableBalance);
    const childBal = new Decimal(selectedChild.availableBalance);

    const parentAfter = parentBal.minus(amt);
    const childAfter = childBal.plus(amt);

    const insufficient = parentBal.lt(amt);
    const inactive =
      wallet.user.status !== "ACTIVE" || selectedChild.status !== "ACTIVE";

    return {
      validAmount: true,
      parsed: amt,
      parentAfter: parentAfter.toFixed(4),
      childAfter: childAfter.toFixed(4),
      insufficient,
      inactive,
    };
  }, [amountInput, selectedChild, wallet]);

  async function refreshAll() {
    setRefreshing(true);
    try {
      const [walletRes, allocRes] = await Promise.all([
        fetch("/api/v1/wallet?includeChildren=true", { cache: "no-store" }),
        fetch("/api/v1/coins/allocations?limit=20", { cache: "no-store" }),
      ]);
      const walletJson = await walletRes.json();
      const allocJson = await allocRes.json();
      if (walletRes.ok && walletJson.wallet) {
        setWallet(walletJson.wallet);
        if (Array.isArray(walletJson.directChildren)) {
          setChildren(walletJson.directChildren);
        }
      }
      if (allocRes.ok && Array.isArray(allocJson.allocations)) {
        setAllocations(allocJson.allocations);
      }
    } finally {
      setRefreshing(false);
    }
  }

  function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessReceipt(null);

    if (!selectedChild) {
      setError(
        isHi
          ? "कृपया पहले एक Direct Child अकाउंट चुनें।"
          : "Please select a direct child account."
      );
      return;
    }
    if (!preview.validAmount || !preview.parsed) {
      setError(
        isHi
          ? "कृपया 0 से अधिक मान्य कॉइन राशि दर्ज करें (अधिकतम 4 दशमलव)।"
          : "Enter a valid positive coin amount (up to 4 decimals)."
      );
      return;
    }
    if (preview.inactive) {
      setError(
        isHi
          ? "कॉइन ट्रांसफर के लिए दोनों अकाउंट ACTIVE होने चाहिए।"
          : "Both accounts must be ACTIVE to perform coin transfers."
      );
      return;
    }
    if (preview.insufficient) {
      setError(
        isHi
          ? "आपके वॉलेट में पर्याप्त उपलब्ध कॉइन्स नहीं हैं।"
          : "Insufficient available coins in your account."
      );
      return;
    }

    setAttemptKey(crypto.randomUUID());
    setConfirmOpen(true);
  }

  async function executeConfirmedTransfer() {
    if (!selectedChild || !preview.parsed) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/v1/coins/allocate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": attemptKey,
        },
        body: JSON.stringify({
          targetUserId: selectedChild.id,
          amount: preview.parsed.toFixed(4),
          direction,
          remarks: remarks.trim() || undefined,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(
          json?.error?.messageHiEn ?? json?.error?.message ?? "Coin transfer failed"
        );
      }

      setConfirmOpen(false);
      setAmountInput("");
      setRemarks("");
      setSuccessReceipt({
        transactionId: json.allocation.transactionId,
        transactionRef: json.allocation.transactionRef,
        amount: json.allocation.amount,
        direction: json.allocation.direction,
        targetUsername: selectedChild.username,
      });

      await refreshAll();
    } catch (err) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : "Coin transfer failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-extrabold tracking-wider text-amber-300">
              <CricketBallSvg className="h-4 w-4" />
              <span>त्वरित डायरेक्ट-चाइल्ड कॉइन ट्रांसफर • सुरक्षित सेटलमेंट</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
              कॉइन वॉलेट ट्रांसफर
            </h1>
            <p className="mt-1 text-sm text-slate-200">
              सीधे अधीनस्थ उपयोगकर्ता के वॉलेट में तुरंत कॉइन्स भेजें।
            </p>
          </div>

          <div className="rounded-xl border border-amber-300/30 bg-white/10 px-4 py-3 text-right backdrop-blur-xs">
            <p className="text-xs font-bold text-amber-300">आपके उपलब्ध कॉइन्स</p>
            <p
              data-testid="coins-parent-balance"
              className="text-2xl font-black tabular-nums text-white"
            >
              <CoinAmount value={wallet.availableBalance} showUnit iconClassName="h-5 w-5" />
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successReceipt && (
        <div
          data-testid="coin-allocation-success"
          className="flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 sm:flex-row sm:items-center sm:justify-between"
        >
            <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
            <span className="flex flex-wrap items-center gap-1">
              {successReceipt.direction === "ALLOCATE" ? "Transferred" : "Reclaimed"}{" "}
              <CoinAmount value={successReceipt.amount} showUnit /> (@{successReceipt.targetUsername}) • Ref:{" "}
              <span className="font-mono font-bold">{successReceipt.transactionRef}</span>
            </span>
          </div>
          {successReceipt.transactionId && (
            <Link
              href={`/transactions/${successReceipt.transactionId}`}
              className="font-bold text-emerald-800 underline"
            >
              रसीद देखें →
            </Link>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Transfer Form */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CricketBatsCrossedSvg className="h-5 w-5" />
              कॉइन ट्रांसफर फ़ॉर्म
            </CardTitle>
            <CardDescription>
              प्रत्येक ट्रांसफर दोहरी प्रविष्टि खाता बही में तुरंत दर्ज होता है।
            </CardDescription>
          </CardHeader>
          <CardContent>
            {children.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <Users className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 font-bold text-[#06122E]">कोई सीधा डाउनलाइन खाता नहीं मिला</p>
                <p className="mt-1 text-xs text-slate-500">
                  कॉइन भेजने से पहले उपयोगकर्ता पृष्ठ से नया खाता बनाएं।
                </p>
                <Link
                  href="/users"
                  className="mt-3 inline-flex min-h-[40px] items-center rounded-xl bg-[#0D47A1] px-4 text-xs font-bold text-white"
                >
                  उपयोगकर्ता खोलें
                </Link>
              </div>
            ) : (
              <form onSubmit={handleReviewSubmit} className="space-y-4">
                {/* Direct Child Selector */}
                <div>
                  <Label htmlFor="coin-target-select">प्राप्तकर्ता खाता चुनें</Label>
                  <select
                    id="coin-target-select"
                    value={targetUserId}
                    onChange={(e) => setTargetUserId(e.target.value)}
                    className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    {children.map((child) => (
                      <option key={child.id} value={child.id}>
                        @{child.username} ({child.role}) —{" "}
                        {formatCoinsWithUnit(child.availableBalance)} [{child.status}]
                      </option>
                    ))}
                  </select>
                </div>

                {/* Amount Input + Quick Presets */}
                <div>
                  <Label htmlFor="coin-amount-input">कॉइन राशि (Coins)</Label>
                  <Input
                    id="coin-amount-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="उदा. 5000"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    required
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {PRESET_AMOUNTS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmountInput(preset)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-[#06122E] hover:bg-amber-100"
                      >
                        <CoinIcon className="h-3.5 w-3.5" />+{formatCoins(preset, 0)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Remarks */}
                <div>
                  <Label htmlFor="coin-remarks-input">टिप्पणी (वैकल्पिक)</Label>
                  <Input
                    id="coin-remarks-input"
                    type="text"
                    maxLength={500}
                    placeholder="उदा. प्रारंभिक बैलेंस"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                  />
                </div>

                {/* Live Impact Preview */}
                {selectedChild && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex items-center justify-between font-bold text-slate-600">
                      <span>ट्रांसफर के बाद आपके कॉइन्स</span>
                      <CoinAmount
                        value={
                          preview.validAmount && preview.parentAfter
                            ? preview.parentAfter
                            : wallet.availableBalance
                        }
                        showUnit
                        className="font-bold text-[#06122E]"
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between font-bold text-slate-600">
                      <span>@{selectedChild.username} के कॉइन्स</span>
                      <CoinAmount
                        value={
                          preview.validAmount && preview.childAfter
                            ? preview.childAfter
                            : selectedChild.availableBalance
                        }
                        showUnit
                        className="font-bold text-[#06122E]"
                      />
                    </div>
                    {preview.insufficient && (
                      <p className="mt-2 font-bold text-red-600">अपर्याप्त कॉइन बैलेंस!</p>
                    )}
                  </div>
                )}

                <Button
                  type="submit"
                  variant="gold"
                  className="w-full"
                  disabled={submitting || children.length === 0}
                >
                  <Coins className="h-4 w-4" />
                  पुष्टि के लिए आगे बढ़ें
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        {/* Direct Children + Recent Allocations */}
        <div className="space-y-6 lg:col-span-7">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>सीधे डाउनलाइन खातों का बैलेंस</CardTitle>
                <CardDescription>आपकी ब्रांच के सीधे अधीनस्थ खाते</CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshAll()}
                disabled={refreshing}
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                ताज़ा करें
              </Button>
            </CardHeader>
            <CardContent>
              {children.length === 0 ? (
                <p className="text-sm text-slate-500">अभी कोई सीधा डाउनलाइन खाता नहीं है।</p>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {children.map((child) => (
                    <div
                      key={child.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#06122E]">
                          @{child.username}
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                          <span>{child.role}</span>
                          <Badge
                            variant={child.status === "ACTIVE" ? "success" : "danger"}
                            className="px-1.5 py-0 text-[10px]"
                          >
                            {child.status}
                          </Badge>
                        </div>
                      </div>
                      <p className="shrink-0 text-sm font-black tabular-nums text-[#06122E]">
                        <CoinAmount value={child.availableBalance} />
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>हाल के कॉइन ट्रांसफर</CardTitle>
            </CardHeader>
            <CardContent>
              {allocations.length === 0 ? (
                <p className="text-sm text-slate-500">अभी तक कोई कॉइन ट्रांसफर दर्ज नहीं हुआ है।</p>
              ) : (
                <div className="space-y-2.5">
                  {allocations.map((alloc) => {
                    const isOutgoing = alloc.fromUser.id === viewerUserId;
                    const isIncoming = alloc.toUser.id === viewerUserId;
                    return (
                      <div
                        key={alloc.id}
                        className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={isIncoming ? "success" : isOutgoing ? "danger" : "default"}
                            >
                              {isIncoming
                                ? "प्राप्त कॉइन्स"
                                : isOutgoing
                                  ? "भेजे गए कॉइन्स"
                                  : alloc.direction}
                            </Badge>
                            {alloc.transactionStatus === "REVERSED" && (
                              <Badge variant="danger">रिवर्स किया गया</Badge>
                            )}
                            <span className="font-mono text-xs font-bold text-slate-700">
                              {alloc.transactionRef}
                            </span>
                          </div>
                          <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-[#06122E]">
                            <span>@{alloc.fromUser.username}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                            <span>@{alloc.toUser.username}</span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatTimestampIST(alloc.createdAt)}
                            {alloc.remarks ? ` • ${alloc.remarks}` : ""}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                          <p
                            className={`text-base font-black tabular-nums ${
                              isIncoming ? "text-emerald-700" : isOutgoing ? "text-red-700" : "text-[#06122E]"
                            }`}
                          >
                            <CoinAmount
                              value={alloc.amount}
                              sign={isIncoming ? "plus" : isOutgoing ? "minus" : "none"}
                              showUnit
                            />
                          </p>
                          {alloc.transactionId && (
                            <Link
                              href={`/transactions/${alloc.transactionId}`}
                              className="text-xs font-bold text-[#0D47A1] hover:underline"
                            >
                              Details →
                            </Link>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Accessible Confirmation Modal */}
      {confirmOpen && selectedChild && preview.parsed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="coin-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
              <h2 id="coin-confirm-title" className="text-lg font-black text-[#06122E]">
                कॉइन ट्रांसफर की पुष्टि करें
              </h2>
            </div>
            <p className="mt-2 text-xs text-slate-600">
              यह कार्रवाई अपरिवर्तनीय लेजर प्रविष्टि बनाएगी। कृपया विवरण जांचें:
            </p>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">प्रकार</span>
                <span className="font-bold text-[#06122E]">
                  {direction === "ALLOCATE" ? "कॉइन आवंटन" : direction}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">प्रेषक</span>
                <span className="font-bold text-[#06122E]">@{wallet.user.username}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">प्राप्तकर्ता</span>
                <span className="font-bold text-[#06122E]">@{selectedChild.username}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2">
                <span className="font-bold text-slate-700">राशि</span>
                <span className="text-base font-black tabular-nums text-[#0D47A1]">
                  <CoinAmount value={preview.parsed.toFixed(4)} showUnit />
                </span>
              </div>
              {remarks.trim() && (
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500">टिप्पणी</span>
                  <span className="max-w-[200px] truncate text-slate-800">{remarks.trim()}</span>
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmOpen(false)}
                disabled={submitting}
              >
                रद्द करें
              </Button>
              <Button
                type="button"
                variant="gold"
                data-testid="confirm-coin-transfer-btn"
                onClick={() => void executeConfirmedTransfer()}
                disabled={submitting}
              >
                {submitting ? "प्रोसेस हो रहा है..." : "पुष्टि करें और भेजें"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
