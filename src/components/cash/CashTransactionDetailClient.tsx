"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { CoinAmount } from "@/components/brand/CoinIcon";
import {
  formatCoinsWithUnit,
  formatTimestampIST,
  getPaymentMethodLabel,
} from "@/components/finance/format-helpers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

export interface CashDetailDto {
  id: string;
  financialTransactionId: string | null;
  transactionRef: string;
  direction: "CHILD_TO_PARENT" | "PARENT_TO_CHILD";
  viewerPerspective: "CASH_RECEIVED" | "CASH_PAID" | "OVERSIGHT";
  parentUser: { id: string; username: string; fullName: string; role: string };
  childUser: { id: string; username: string; fullName: string; role: string };
  payerUser: { id: string; username: string; fullName: string; role: string };
  receiverUser: { id: string; username: string; fullName: string; role: string };
  amount: string;
  paymentMethod: string;
  externalRef: string | null;
  transactionDate: string;
  status: string;
  isSelfReportedUnverified: boolean;
  notes: string | null;
  createdByUser: { id: string; username: string; fullName: string; role: string };
  createdAt: string;
  financialTransaction: {
    id: string;
    transactionRef: string;
    status: string;
    totalDebit: string;
    totalCredit: string;
    reversesTransaction: { id: string; transactionRef: string; category: string; status: string } | null;
    reversedByTransaction: {
      id: string;
      transactionRef: string;
      category: string;
      status: string;
      createdAt: string;
    } | null;
    ledgerEntries: Array<{
      id: string;
      accountUser: { id: string; username: string; fullName: string; role: string } | null;
      counterpartyUser: { id: string; username: string; fullName: string; role: string } | null;
      direction: "DEBIT" | "CREDIT";
      bucket: string;
      category: string;
      amount: string;
      bucketBalanceAfter: string | null;
      isBalanceMasked: boolean;
      createdAt: string;
    }>;
  } | null;
  auditLogs: Array<{
    id: string;
    action: string;
    actorRole: string | null;
    createdAt: string;
  }>;
}

export function CashTransactionDetailClient({
  initialDetail,
  actorRole,
  locale,
}: {
  initialDetail: CashDetailDto;
  actorRole: string;
  locale: "hi-en" | "en";
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<CashDetailDto>(initialDetail);
  const [reason, setReason] = useState("");
  const [confirmReverse, setConfirmReverse] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isHi = locale !== "en";
  const isRecv = detail.viewerPerspective === "CASH_RECEIVED";
  const isPaid = detail.viewerPerspective === "CASH_PAID";
  const canReverse =
    actorRole === "MASTER_ADMIN" &&
    detail.status !== "REVERSED" &&
    detail.financialTransaction?.status === "POSTED";

  async function handleReverse() {
    if (!detail.financialTransaction) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/ledger/reversals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `cash-rev-${detail.id}-${Date.now()}`,
        },
        body: JSON.stringify({
          transactionId: detail.financialTransaction.id,
          reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.messageHiEn ?? json?.error?.message ?? "Reversal failed");
      }

      setConfirmReverse(false);
      setDetail((prev) => ({
        ...prev,
        status: "REVERSED",
        financialTransaction: prev.financialTransaction
          ? {
              ...prev.financialTransaction,
              status: "REVERSED",
              reversedByTransaction: {
                id: json.reversalTransaction.id,
                transactionRef: json.reversalTransaction.transactionRef,
                category: json.reversalTransaction.category,
                status: json.reversalTransaction.status,
                createdAt: json.reversalTransaction.createdAt,
              },
            }
          : null,
      }));
      router.refresh();
    } catch (err) {
      setConfirmReverse(false);
      setError(err instanceof Error ? err.message : "कैश ट्रांजैक्शन रिवर्स करने में त्रुटि हुई");
    } finally {
      setSubmitting(false);
    }
  }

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

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={isRecv ? "success" : isPaid ? "danger" : "neutral"}>
            {isRecv
              ? "Your View: Cash Received / प्राप्त"
              : isPaid
                ? "Your View: Cash Paid / भुगतान"
                : "Branch Oversight View"}
          </Badge>
          <Badge variant={detail.status === "REVERSED" ? "warning" : "default"}>
            {detail.status}
          </Badge>
        </div>
      </div>

      {/* Main Shared Cash Receipt Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle data-testid="cash-detail-ref" className="font-mono text-xl text-[#06122E]">
                {detail.transactionRef}
              </CardTitle>
              <CardDescription>
                {formatTimestampIST(detail.transactionDate)} • Recorded By @
                {detail.createdByUser.username} ({detail.createdByUser.role})
              </CardDescription>
            </div>
            <div className="text-left sm:text-right">
              <p
                data-testid="cash-detail-amount"
                className={`text-2xl font-black tabular-nums ${
                  isRecv ? "text-emerald-700" : isPaid ? "text-red-700" : "text-[#0D47A1]"
                }`}
              >
                <CoinAmount value={detail.amount} showUnit iconClassName="h-5 w-5" />
              </p>
              <p className="text-xs font-semibold text-slate-500">
                {getPaymentMethodLabel(detail.paymentMethod, locale)}
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Payer -> Receiver Shared Strip */}
          <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 sm:items-center">
            <div>
              <p className="text-xs font-bold uppercase text-slate-500">Payer / भुगतानकर्ता</p>
              <p className="text-base font-extrabold text-[#06122E]">
                @{detail.payerUser.username}
              </p>
              <p className="text-xs text-slate-600">
                {detail.payerUser.fullName} ({detail.payerUser.role})
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs font-extrabold text-amber-700">
              <ArrowRight className="h-5 w-5" />
              <span>{detail.direction}</span>
            </div>

            <div className="sm:text-right">
              <p className="text-xs font-bold uppercase text-slate-500">Receiver / प्राप्तकर्ता</p>
              <p className="text-base font-extrabold text-[#06122E]">
                @{detail.receiverUser.username}
              </p>
              <p className="text-xs text-slate-600">
                {detail.receiverUser.fullName} ({detail.receiverUser.role})
              </p>
            </div>
          </div>

          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Payment Method</p>
              <p className="font-bold text-[#06122E]">
                {getPaymentMethodLabel(detail.paymentMethod, locale)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs text-slate-500">External / Receipt Ref</p>
              <p className="font-mono font-bold text-[#06122E]">
                {detail.externalRef ?? "—"}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Record Created</p>
              <p className="font-semibold text-[#06122E]">{formatTimestampIST(detail.createdAt)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Status</p>
              <p className="font-bold text-[#06122E]">
                {detail.status === "RECORDED"
                  ? "RECORDED (Self-Reported)"
                  : detail.status}
              </p>
            </div>
          </div>

          {detail.notes && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
              <span className="font-bold text-slate-600">Notes: </span>
              <span className="text-[#06122E]">{detail.notes}</span>
            </div>
          )}

          {detail.status === "RECORDED" && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                This entry is self-reported (<code>RECORDED</code>) and not independently verified by a
                payment gateway or 2-party confirmation workflow.
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Immutable Ledger Entries */}
      {detail.financialTransaction && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">
                {isHi ? "डबल-एंट्री लेजर रिकॉर्ड / Immutable Ledger Lines" : "Double-Entry CASH Ledger Lines"}
              </CardTitle>
              <Link
                href={`/transactions/${detail.financialTransaction.id}`}
                className="text-xs font-bold text-[#0D47A1] hover:underline"
              >
                Open Full Financial Transaction →
              </Link>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {detail.financialTransaction.reversedByTransaction && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900">
                Reversed by:{" "}
                <Link
                  href={`/transactions/${detail.financialTransaction.reversedByTransaction.id}`}
                  className="font-mono underline text-[#0D47A1]"
                >
                  {detail.financialTransaction.reversedByTransaction.transactionRef}
                </Link>
              </div>
            )}

            {detail.financialTransaction.ledgerEntries.map((entry) => {
              const isCredit = entry.direction === "CREDIT";
              return (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={isCredit ? "success" : "danger"}>{entry.direction}</Badge>
                    <Badge variant="neutral">{entry.bucket}</Badge>
                    <span className="text-sm font-bold text-[#06122E]">
                      @{entry.accountUser?.username ?? "user"}
                    </span>
                    <span className="text-xs text-slate-500">
                      Counterparty: @{entry.counterpartyUser?.username ?? "-"}
                    </span>
                  </div>
                  <div className="text-left sm:text-right">
                    <p
                      className={`text-base font-black tabular-nums ${
                        isCredit ? "text-emerald-700" : "text-red-700"
                      }`}
                    >
                      <CoinAmount value={entry.amount} sign={isCredit ? "plus" : "minus"} showUnit />
                    </p>
                    <p className="text-xs text-slate-500">
                      {entry.isBalanceMasked
                        ? "Masked (Upline Privacy)"
                        : entry.bucketBalanceAfter !== null
                          ? `CASH Net After: ${formatCoinsWithUnit(entry.bucketBalanceAfter)}`
                          : "—"}
                    </p>
                  </div>
                </div>
              );
            })}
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

      {/* Master Admin Reversal Section */}
      {canReverse && (
        <Card className="border-red-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-700">
              <RotateCcw className="h-5 w-5" />
              {isHi ? "मास्टर एडमिन रिवर्सल / Reverse Cash Entry" : "Master Admin Reversal"}
            </CardTitle>
            <CardDescription>
              Reversal posts compensating ledger entries and sets this cash entry status to REVERSED.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="cash-rev-reason">Reversal Reason</Label>
              <Input
                id="cash-rev-reason"
                type="text"
                minLength={3}
                maxLength={500}
                placeholder="Reason for reversing this recorded cash transaction"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="destructive"
              data-testid="reverse-cash-btn"
              disabled={reason.trim().length < 3 || submitting}
              onClick={() => setConfirmReverse(true)}
            >
              <RotateCcw className="h-4 w-4" />
              Reverse Cash Transaction
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Audit Logs */}
      {detail.auditLogs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-[#0D47A1]" />
              Audit History
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {detail.auditLogs.map((log) => (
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
              <h2 className="text-lg font-black text-[#06122E]">Confirm Cash Reversal</h2>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Reverse <span className="font-mono font-bold">{detail.transactionRef}</span> (
              {formatCoinsWithUnit(detail.amount)})? Reason: &ldquo;{reason.trim()}&rdquo;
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
                data-testid="confirm-cash-reversal-btn"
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
