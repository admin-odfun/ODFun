"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { CoinAmount } from "@/components/brand/CoinIcon";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import {
  formatCoinsWithUnit,
  formatTimestampIST,
  getCategoryLabel,
} from "./format-helpers";

interface TransactionDetail {
  id: string;
  transactionRef: string;
  category: string;
  status: "POSTED" | "REVERSED";
  totalDebit: string;
  totalCredit: string;
  referenceType: string;
  referenceId: string;
  description: string | null;
  createdBy: { id: string; username: string; fullName: string; role: string } | null;
  createdAt: string;
  reversesTransaction: {
    id: string;
    transactionRef: string;
    category: string;
    status: string;
  } | null;
  reversedByTransaction: {
    id: string;
    transactionRef: string;
    category: string;
    status: string;
    createdAt: string;
  } | null;
  coinAllocation: {
    id: string;
    transactionRef: string;
    direction: string;
    amount: string;
    remarks: string | null;
    fromUser: { id: string; username: string; fullName: string; role: string };
    toUser: { id: string; username: string; fullName: string; role: string };
    createdAt: string;
  } | null;
  cashTransaction?: {
    id: string;
    transactionRef: string;
    direction: string;
    status: string;
    paymentMethod: string;
    externalRef: string | null;
    amount: string;
    transactionDate: string;
    notes: string | null;
    payerUser: { id: string; username: string; fullName: string; role: string };
    receiverUser: { id: string; username: string; fullName: string; role: string };
    createdAt: string;
  } | null;
  ledgerEntries: Array<{
    id: string;
    entryGroupId: string;
    accountScope: string;
    accountUser: { id: string | null; username: string; fullName: string; role: string | null } | null;
    counterpartyUser: { id: string; username: string; fullName: string; role: string } | null;
    direction: "DEBIT" | "CREDIT";
    bucket: string;
    category: string;
    amount: string;
    bucketBalanceAfter: string | null;
    isBalanceMasked: boolean;
    reversesEntryId: string | null;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    actorRole: string | null;
    targetType: string;
    targetId: string | null;
    createdAt: string;
  }>;
}

export function TransactionDetailClient({
  initialTransaction,
  actorRole,
  locale,
}: {
  initialTransaction: TransactionDetail;
  actorRole: string;
  locale: "hi-en" | "en";
}) {
  const router = useRouter();
  const [tx, setTx] = useState<TransactionDetail>(initialTransaction);
  const [reason, setReason] = useState("");
  const [confirmReverse, setConfirmReverse] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reversalResultId, setReversalResultId] = useState<string | null>(
    initialTransaction.reversedByTransaction?.id ?? null
  );

  const isHi = locale !== "en";
  const canReverse =
    actorRole === "MASTER_ADMIN" &&
    tx.status === "POSTED" &&
    (tx.category === "COIN_ALLOCATION" ||
      tx.category === "COIN_SUPPLY" ||
      tx.category === "COIN_RECLAIM" ||
      tx.category === "OPENING_BALANCE" ||
      tx.category === "CASH_SETTLEMENT");

  async function handleReverse() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/ledger/reversals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `ui-rev-${tx.id}-${Date.now()}`,
        },
        body: JSON.stringify({
          transactionId: tx.id,
          reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.messageHiEn ?? json?.error?.message ?? "Reversal failed");
      }

      setConfirmReverse(false);
      setReversalResultId(json.reversalTransaction.id);
      setTx((prev) => ({
        ...prev,
        status: "REVERSED",
        reversedByTransaction: {
          id: json.reversalTransaction.id,
          transactionRef: json.reversalTransaction.transactionRef,
          category: json.reversalTransaction.category,
          status: json.reversalTransaction.status,
          createdAt: json.reversalTransaction.createdAt,
        },
      }));
      router.refresh();
    } catch (err) {
      setConfirmReverse(false);
      setError(err instanceof Error ? err.message : "ट्रांजैक्शन रिवर्स करने में त्रुटि हुई");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/ledger"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-[#06122E] hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          {isHi ? "लेजर पर वापस जाएं / Back to Ledger" : "Back to Ledger"}
        </Link>

        <div className="flex items-center gap-2">
          <Badge variant={tx.status === "POSTED" ? "success" : "warning"}>{tx.status}</Badge>
          <Badge variant="default">{getCategoryLabel(tx.category, locale)}</Badge>
        </div>
      </div>

      {/* Transaction Header Summary */}
      <Card>
        <CardHeader>
          <CardTitle className="font-mono text-lg text-[#06122E] sm:text-xl">
            {tx.transactionRef}
          </CardTitle>
          <CardDescription>
            {tx.description ?? "Double-entry balanced financial transaction"} •{" "}
            {formatTimestampIST(tx.createdAt)}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-500">Total Debit</p>
            <p className="text-lg font-black tabular-nums text-red-700">
              <CoinAmount value={tx.totalDebit} showUnit />
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-500">Total Credit</p>
            <p className="text-lg font-black tabular-nums text-emerald-700">
              <CoinAmount value={tx.totalCredit} showUnit />
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-500">Initiated By</p>
            <p className="text-sm font-bold text-[#06122E]">
              {tx.createdBy ? `@${tx.createdBy.username} (${tx.createdBy.role})` : "SYSTEM"}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-500">Balanced Status</p>
            <p className="flex items-center gap-1 text-sm font-bold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              DEBIT == CREDIT
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Reversal Links */}
      {(tx.reversesTransaction || tx.reversedByTransaction || reversalResultId) && (
        <Card className="border-amber-300 bg-amber-50/70">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-5 text-sm">
            {tx.reversesTransaction && (
              <div>
                <span className="font-bold text-amber-900">This entry reverses: </span>
                <Link
                  href={`/transactions/${tx.reversesTransaction.id}`}
                  className="font-mono font-bold text-[#0D47A1] underline"
                >
                  {tx.reversesTransaction.transactionRef}
                </Link>
              </div>
            )}
            {(tx.reversedByTransaction || reversalResultId) && (
              <div>
                <span className="font-bold text-amber-900">Reversed by transaction: </span>
                <Link
                  href={`/transactions/${tx.reversedByTransaction?.id ?? reversalResultId}`}
                  className="font-mono font-bold text-[#0D47A1] underline"
                >
                  {tx.reversedByTransaction?.transactionRef ?? reversalResultId}
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Coin Allocation Metadata */}
      {tx.coinAllocation && (
        <Card>
          <CardHeader>
            <CardTitle>{isHi ? "कॉइन ट्रांसफर विवरण / Allocation Details" : "Coin Allocation Details"}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#06122E]">
              <span>
                @{tx.coinAllocation.fromUser.username} ({tx.coinAllocation.fromUser.role})
              </span>
              <ArrowRight className="h-4 w-4 text-amber-600" />
              <span>
                @{tx.coinAllocation.toUser.username} ({tx.coinAllocation.toUser.role})
              </span>
            </div>
            <p className="text-xl font-black tabular-nums text-[#0D47A1]">
              <CoinAmount value={tx.coinAllocation.amount} showUnit />
            </p>
          </CardContent>
        </Card>
      )}

      {/* Cash Transaction Metadata */}
      {tx.cashTransaction && (
        <Card>
          <CardHeader>
            <CardTitle>{isHi ? "कैश ट्रांजैक्शन विवरण / Cash Details" : "Cash Transaction Details"}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#06122E]">
                <span>@{tx.cashTransaction.payerUser.username} (Payer)</span>
                <ArrowRight className="h-4 w-4 text-amber-600" />
                <span>@{tx.cashTransaction.receiverUser.username} (Receiver)</span>
              </div>
              <p className="text-xs text-slate-600">
                Method: {tx.cashTransaction.paymentMethod} • Status: {tx.cashTransaction.status}
                {tx.cashTransaction.externalRef ? ` • Ref: ${tx.cashTransaction.externalRef}` : ""}
              </p>
              <Link
                href={`/cash-transactions/${tx.cashTransaction.id}`}
                className="inline-block text-xs font-bold text-[#0D47A1] hover:underline"
              >
                Open Shared Cash Receipt →
              </Link>
            </div>
            <p className="text-xl font-black tabular-nums text-[#0D47A1]">
              <CoinAmount value={tx.cashTransaction.amount} showUnit />
            </p>
          </CardContent>
        </Card>
      )}

      {/* Ledger Entries Breakdown */}
      <Card>
        <CardHeader>
          <CardTitle>{isHi ? "डबल-एंट्री लेजर लाइनें / Ledger Lines" : "Double-Entry Ledger Breakdown"}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2.5">
            {tx.ledgerEntries.map((entry) => {
              const isCredit = entry.direction === "CREDIT";
              return (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={isCredit ? "success" : "danger"}>{entry.direction}</Badge>
                      <Badge variant="neutral">{entry.bucket}</Badge>
                      <span className="text-sm font-bold text-[#06122E]">
                        {entry.accountScope === "SYSTEM_TREASURY"
                          ? "SYSTEM_TREASURY"
                          : `@${entry.accountUser?.username ?? "user"} (${entry.accountUser?.role ?? ""})`}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Counterparty:{" "}
                      {entry.counterpartyUser ? `@${entry.counterpartyUser.username}` : "SYSTEM_TREASURY"}
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    <p
                      className={`text-base font-black tabular-nums ${
                        isCredit ? "text-emerald-700" : "text-red-700"
                      }`}
                    >
                      <CoinAmount value={entry.amount} sign={isCredit ? "plus" : "minus"} showUnit />
                    </p>
                    <p className="mt-0.5 flex items-center justify-end gap-1 text-xs font-semibold tabular-nums text-slate-500">
                      {entry.isBalanceMasked
                        ? "Balance Masked (Upline Privacy)"
                        : entry.accountScope === "USER" && entry.bucketBalanceAfter !== null
                          ? `Bal After: ${formatCoinsWithUnit(entry.bucketBalanceAfter)}`
                          : "Treasury Entry"}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
        >
          {error}
        </div>
      )}

      {/* Master Admin Reversal Action */}
      {canReverse && (
        <Card className="border-red-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-700">
              <RotateCcw className="h-5 w-5" />
              {isHi ? "मास्टर एडमिन रिवर्सल / Reverse Transaction" : "Master Admin Transaction Reversal"}
            </CardTitle>
            <CardDescription>
              {isHi
                ? "रिवर्सल मूल एंट्री को डिलीट नहीं करता, बल्कि विपरीत बैलेंस एडजस्टमेंट के साथ नई REVERSAL एंट्री बनाता है।"
                : "Posts compensating reversed DEBIT/CREDIT entries and marks this transaction REVERSED."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="reversal-reason-input">Reversal Reason / रिवर्सल का कारण</Label>
              <Input
                id="reversal-reason-input"
                type="text"
                minLength={3}
                maxLength={500}
                placeholder="e.g. Incorrect coin allocation amount entered"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="destructive"
              disabled={reason.trim().length < 3 || submitting}
              onClick={() => setConfirmReverse(true)}
            >
              <RotateCcw className="h-4 w-4" />
              Reverse Transaction / रिवर्सल करें
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Audit Trail (Master Admin Only) */}
      {tx.auditLogs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-[#0D47A1]" />
              Audit Log Events
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {tx.auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
              >
                <span className="font-mono font-bold text-[#06122E]">{log.action}</span>
                <span className="text-slate-500">{formatTimestampIST(log.createdAt)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {confirmReverse && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="h-5 w-5" />
              <h2 className="text-lg font-black text-[#06122E]">Confirm Reversal</h2>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Reverse <span className="font-mono font-bold">{tx.transactionRef}</span> (
              {formatCoinsWithUnit(tx.totalDebit)})? Reason: &ldquo;{reason.trim()}&rdquo;
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmReverse(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => void handleReverse()}
                disabled={submitting}
              >
                {submitting ? "Reversing..." : "Confirm Reversal"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
