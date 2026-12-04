"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Decimal from "decimal.js";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ShieldAlert,
} from "lucide-react";
import { CoinAmount, CoinIcon } from "@/components/brand/CoinIcon";
import { CricketBallSvg } from "@/components/brand/CricketElements";
import {
  formatCoins,
  getPaymentMethodLabel,
} from "@/components/finance/format-helpers";
import type { AuthorizedCounterparty } from "@/server/finance/cash-transaction.service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

const PRESET_AMOUNTS = ["1000", "5000", "10000", "25000", "50000"];

export function NewCashTransactionClient({
  actorUsername,
  actorRole,
  actorCoinBalance,
  counterparties,
  locale,
}: {
  actorUsername: string;
  actorRole: string;
  actorCoinBalance: string;
  counterparties: AuthorizedCounterparty[];
  locale: "hi-en" | "en";
}) {
  const router = useRouter();
  const isHi = locale !== "en";

  const [perspectiveType, setPerspectiveType] = useState<"CASH_RECEIVED" | "CASH_PAID">(
    "CASH_PAID"
  );
  const [counterpartyUserId, setCounterpartyUserId] = useState<string>(
    counterparties[0]?.id ?? ""
  );
  const [amountInput, setAmountInput] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<
    "CASH" | "BANK_TRANSFER" | "UPI" | "OTHER"
  >("CASH");
  const [externalRef, setExternalRef] = useState("");
  const [transactionDate, setTransactionDate] = useState(() => {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  });
  const [notes, setNotes] = useState("");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [attemptKey, setAttemptKey] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdReceipt, setCreatedReceipt] = useState<{
    id: string;
    transactionRef: string;
    amount: string;
    payerUsername: string;
    receiverUsername: string;
    viewerPerspective: string;
  } | null>(null);

  const selectedCounterparty =
    counterparties.find((c) => c.id === counterpartyUserId) ?? null;

  const preview = useMemo(() => {
    const clean = amountInput.trim();
    if (!clean || !/^\d+(?:\.\d{1,4})?$/.test(clean) || !selectedCounterparty) {
      return { validAmount: false, parsed: null, inactive: false };
    }
    const amt = new Decimal(clean);
    if (amt.lte(0)) {
      return { validAmount: false, parsed: null, inactive: false };
    }
    const inactive = selectedCounterparty.status !== "ACTIVE";
    const payerUsername =
      perspectiveType === "CASH_PAID" ? actorUsername : selectedCounterparty.username;
    const receiverUsername =
      perspectiveType === "CASH_RECEIVED" ? actorUsername : selectedCounterparty.username;

    return {
      validAmount: true,
      parsed: amt,
      inactive,
      payerUsername,
      receiverUsername,
      actorSees: perspectiveType === "CASH_RECEIVED" ? "Cash Received / प्राप्त" : "Cash Paid / भुगतान",
      counterpartySees:
        perspectiveType === "CASH_RECEIVED"
          ? "Cash Paid / भुगतान"
          : "Cash Received / प्राप्त",
    };
  }, [actorUsername, amountInput, perspectiveType, selectedCounterparty]);

  function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreatedReceipt(null);

    if (!selectedCounterparty) {
      setError(
        isHi
          ? "कृपया पहले अधिकृत Direct Parent या Direct Child चुनें।"
          : "Please select an authorized Direct Parent or Direct Child."
      );
      return;
    }
    if (!preview.validAmount || !preview.parsed) {
      setError(
        isHi
          ? "कृपया 0 से अधिक मान्य कैश राशि दर्ज करें (अधिकतम 4 दशमलव)।"
          : "Enter a valid positive cash amount (up to 4 decimals)."
      );
      return;
    }
    if (preview.inactive) {
      setError(
        isHi
          ? `अकाउंट @${selectedCounterparty.username} (${selectedCounterparty.status}) सक्रिय नहीं है।`
          : `Counterparty @${selectedCounterparty.username} (${selectedCounterparty.status}) is not ACTIVE.`
      );
      return;
    }

    setAttemptKey(crypto.randomUUID());
    setConfirmOpen(true);
  }

  async function executeSubmit() {
    if (!selectedCounterparty || !preview.parsed) return;
    setSubmitting(true);
    setError(null);

    try {
      const isoDate = transactionDate ? new Date(transactionDate).toISOString() : undefined;
      const res = await fetch("/api/v1/cash/transactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": attemptKey,
        },
        body: JSON.stringify({
          perspectiveType,
          counterpartyUserId: selectedCounterparty.id,
          amount: preview.parsed.toFixed(4),
          paymentMethod,
          externalRef: externalRef.trim() || undefined,
          transactionDate: isoDate,
          notes: notes.trim() || undefined,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(
          json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to record cash transaction"
        );
      }

      const tx = json.cashTransaction;
      setConfirmOpen(false);
      setCreatedReceipt({
        id: tx.id,
        transactionRef: tx.transactionRef,
        amount: tx.amount,
        payerUsername: tx.payerUser.username,
        receiverUsername: tx.receiverUser.username,
        viewerPerspective: tx.viewerPerspective,
      });
      setAmountInput("");
      setExternalRef("");
      setNotes("");
      router.refresh();
    } catch (err) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : "Failed to submit cash entry");
    } finally {
      setSubmitting(false);
    }
  }

  const extRefPlaceholder =
    paymentMethod === "UPI"
      ? "Optional UPI Ref / UTR ID (not gateway-verified)"
      : paymentMethod === "BANK_TRANSFER"
        ? "Optional IMPS / NEFT / RTGS Reference ID"
        : "Optional Receipt No. / Reference";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/cash-transactions"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-[#06122E] hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          {isHi ? "कैश इतिहास पर वापस जाएं / Back to Cash" : "Back to Cash Ledger"}
        </Link>

        <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600">
          Your Coin Wallet:{" "}
          <strong className="tabular-nums text-[#06122E]">
            <CoinAmount value={actorCoinBalance} showUnit iconClassName="h-3.5 w-3.5" />
          </strong>{" "}
          (Remains Unchanged)
        </div>
      </div>

      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <div className="relative z-10">
          <div className="mb-1 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
            <CricketBallSvg className="h-4 w-4" />
            <span>Single Shared Transaction Record • Double-Entry CASH Bucket</span>
          </div>
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
            {isHi ? "नया कैश ट्रांजैक्शन दर्ज करें / Record Cash Transaction" : "Record Cash Transaction"}
          </h1>
          <p className="mt-1 text-sm text-slate-200">
            @{actorUsername} ({actorRole})
          </p>
        </div>
      </div>

      {counterparties.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-slate-600">
            {isHi
              ? "कोई अधिकृत Direct Parent या Direct Child अकाउंट उपलब्ध नहीं है।"
              : "No authorized Direct Parent or Direct Child counterparties are available yet."}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          {/* Entry Form */}
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>
                {isHi ? "ट्रांजैक्शन विवरण / Cash Entry Form" : "Cash Entry Details"}
              </CardTitle>
              <CardDescription>
                {isHi
                  ? "केवल सीधे Parent या सीधे Direct Child के साथ ही एंट्री संभव है।"
                  : "Strictly restricted to your direct parent or direct children."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleReviewSubmit} className="space-y-4">
                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
                  >
                    {error}
                  </div>
                )}

                {createdReceipt && (
                  <div
                    data-testid="cash-success-banner"
                    className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900"
                  >
                    <div className="flex items-center gap-2 font-extrabold">
                      <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                      <span className="flex items-center gap-1">
                        Cash Transaction Recorded (
                        <CoinAmount value={createdReceipt.amount} showUnit iconClassName="h-3.5 w-3.5" />)
                      </span>
                    </div>
                    <p className="mt-1 text-xs">
                      Shared Ref:{" "}
                      <span className="font-mono font-bold">
                        {createdReceipt.transactionRef}
                      </span>{" "}
                      • @{createdReceipt.payerUsername} → @{createdReceipt.receiverUsername}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-3 text-xs font-bold">
                      <Link
                        href={`/cash-transactions/${createdReceipt.id}`}
                        className="text-[#0D47A1] underline"
                      >
                        View Shared Detail →
                      </Link>
                      <Link href="/cash-transactions" className="text-emerald-800 underline">
                        Open Cash History →
                      </Link>
                    </div>
                  </div>
                )}

                {/* Transaction Type */}
                <div>
                  <Label>Transaction Type / लेन-देन का प्रकार</Label>
                  <div className="mt-1.5 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      data-testid="cash-type-received"
                      onClick={() => setPerspectiveType("CASH_RECEIVED")}
                      className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-extrabold transition-colors cursor-pointer ${
                        perspectiveType === "CASH_RECEIVED"
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-slate-300 bg-white text-[#06122E] hover:bg-slate-50"
                      }`}
                    >
                      <ArrowDownLeft className="h-4 w-4" />
                      Cash Received / प्राप्त
                    </button>
                    <button
                      type="button"
                      data-testid="cash-type-paid"
                      onClick={() => setPerspectiveType("CASH_PAID")}
                      className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-extrabold transition-colors cursor-pointer ${
                        perspectiveType === "CASH_PAID"
                          ? "border-red-600 bg-red-600 text-white"
                          : "border-slate-300 bg-white text-[#06122E] hover:bg-slate-50"
                      }`}
                    >
                      <ArrowUpRight className="h-4 w-4" />
                      Cash Paid / भुगतान
                    </button>
                  </div>
                </div>

                {/* Authorized Counterparty */}
                <div>
                  <Label htmlFor="cash-counterparty">
                    {isHi ? "प्रतिपक्ष चुनें (Parent या Direct Child)" : "Direct Parent or Child Account"}
                  </Label>
                  <select
                    id="cash-counterparty"
                    data-testid="cash-counterparty-select"
                    value={counterpartyUserId}
                    onChange={(e) => setCounterpartyUserId(e.target.value)}
                    className="mt-1 flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E]"
                  >
                    {counterparties.map((c) => (
                      <option key={c.id} value={c.id}>
                        [{c.relationship === "PARENT" ? "Direct Parent" : "Direct Child"}] @
                        {c.username} ({c.role}) — {c.fullName} [{c.status}]
                      </option>
                    ))}
                  </select>
                </div>

                {/* Amount */}
                <div>
                  <Label htmlFor="cash-amount">Amount (Coins) / कॉइन राशि</Label>
                  <Input
                    id="cash-amount"
                    data-testid="cash-amount-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 10000"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    required
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {PRESET_AMOUNTS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmountInput(preset)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-[#06122E] hover:bg-amber-50 hover:border-amber-400 cursor-pointer"
                      >
                        <CoinIcon className="h-3.5 w-3.5" />+{formatCoins(preset, 0)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Payment Method & Optional External Ref */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="cash-method-input">Payment Method / माध्यम</Label>
                    <select
                      id="cash-method-input"
                      data-testid="cash-method-select"
                      value={paymentMethod}
                      onChange={(e) =>
                        setPaymentMethod(
                          e.target.value as "CASH" | "BANK_TRANSFER" | "UPI" | "OTHER"
                        )
                      }
                      className="mt-1 flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#06122E]"
                    >
                      <option value="CASH">Cash / नकद</option>
                      <option value="BANK_TRANSFER">Bank Transfer / बैंक ट्रांसफर</option>
                      <option value="UPI">UPI / यूपीआई</option>
                      <option value="OTHER">Other / अन्य</option>
                    </select>
                  </div>

                  <div>
                    <Label htmlFor="cash-ext-ref">
                      {paymentMethod === "CASH"
                        ? "Receipt Ref (Optional)"
                        : "External Ref ID (Optional)"}
                    </Label>
                    <Input
                      id="cash-ext-ref"
                      data-testid="cash-external-ref-input"
                      type="text"
                      maxLength={120}
                      placeholder={extRefPlaceholder}
                      value={externalRef}
                      onChange={(e) => setExternalRef(e.target.value)}
                    />
                  </div>
                </div>

                {/* Date & Notes */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="cash-date">Transaction Date & Time</Label>
                    <Input
                      id="cash-date"
                      data-testid="cash-date-input"
                      type="datetime-local"
                      value={transactionDate}
                      onChange={(e) => setTransactionDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cash-notes">Notes / विवरण (Optional)</Label>
                    <Input
                      id="cash-notes"
                      data-testid="cash-notes-input"
                      type="text"
                      maxLength={500}
                      placeholder="Hand cash / receipt details"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="gold"
                  className="w-full"
                  data-testid="cash-review-btn"
                  disabled={!preview.validAmount || preview.inactive || submitting}
                >
                  {isHi ? "प्रीव्यू देखें व दर्ज करें / Review & Record Cash" : "Review & Record Cash"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Dual-Perspective Live Preview */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>
                {isHi ? "लाइव दो-तरफ़ा प्रीव्यू / Live Shared Preview" : "Live Dual-Perspective Preview"}
              </CardTitle>
              <CardDescription>
                One shared transaction generates opposite perspectives automatically.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {preview.validAmount && preview.parsed && selectedCounterparty ? (
                <div
                  data-testid="cash-live-preview"
                  className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="flex items-center justify-between text-xs font-bold text-[#06122E]">
                    <span>@{preview.payerUsername} (Pays)</span>
                    <ArrowRight className="h-4 w-4 text-amber-600" />
                    <span>@{preview.receiverUsername} (Receives)</span>
                  </div>

                  <p className="text-center text-2xl font-black tabular-nums text-[#0D47A1]">
                    <CoinAmount value={preview.parsed.toFixed(4)} showUnit iconClassName="h-5 w-5" />
                  </p>

                  <div className="space-y-2 border-t border-slate-200 pt-3 text-xs">
                    <div className="flex justify-between rounded-lg bg-white p-2.5 border border-slate-200">
                      <span className="font-bold text-slate-600">You see (@{actorUsername}):</span>
                      <span className="font-extrabold text-[#06122E]">{preview.actorSees}</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-white p-2.5 border border-slate-200">
                      <span className="font-bold text-slate-600">
                        @{selectedCounterparty.username} sees:
                      </span>
                      <span className="font-extrabold text-[#06122E]">
                        {preview.counterpartySees}
                      </span>
                    </div>
                  </div>

                  <p className="text-[11px] font-semibold text-slate-600">
                    Method: {getPaymentMethodLabel(paymentMethod, locale)} • Status: RECORDED
                    (Self-Reported)
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                  Enter an amount and select a parent or direct child to preview both participants&apos;
                  views.
                </div>
              )}

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-slate-700">
                <div className="flex items-center gap-1.5 font-bold text-amber-900">
                  <ShieldAlert className="h-4 w-4" />
                  No Automatic Settlement Effects
                </div>
                <p className="mt-1">
                  Recording Cash does not alter Coin Wallet, bet limits, P&L share, or commission
                  balances.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmOpen && preview.parsed && selectedCounterparty && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
              <h2 className="text-lg font-black text-[#06122E]">
                {isHi ? "कैश एंट्री कन्फर्म करें / Confirm Cash Record" : "Confirm Cash Transaction"}
              </h2>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Payer:</span>
                <strong>@{preview.payerUsername}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Receiver:</span>
                <strong>@{preview.receiverUsername}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Amount:</span>
                <strong className="tabular-nums text-[#0D47A1]">
                  <CoinAmount value={preview.parsed.toFixed(4)} showUnit />
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Method:</span>
                <strong>{getPaymentMethodLabel(paymentMethod, locale)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Status:</span>
                <Badge variant="default">RECORDED (Self-Reported)</Badge>
              </div>
            </div>

            <p className="mt-3 text-xs text-slate-600">
              Both participants will share the same immutable transaction reference. Coin Wallet balances
              remain unchanged.
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="gold"
                data-testid="confirm-cash-submit-btn"
                onClick={() => void executeSubmit()}
                disabled={submitting}
              >
                {submitting ? "Recording..." : "Confirm & Record"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
