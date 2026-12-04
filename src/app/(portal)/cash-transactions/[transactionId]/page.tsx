import Link from "next/link";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { requirePortalActor } from "@/server/rbac/page-auth";
import { getCashTransactionDetailForActor } from "@/server/finance/cash-transaction.service";
import { FinanceError } from "@/server/finance/errors";
import { CashTransactionDetailClient } from "@/components/cash/CashTransactionDetailClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default async function CashTransactionDetailPage({
  params,
}: {
  params: Promise<{ transactionId: string }>;
}) {
  const actor = await requirePortalActor();
  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";
  const { transactionId } = await params;

  try {
    const { cashTransaction } = await getCashTransactionDetailForActor(
      actor,
      transactionId
    );
    return (
      <CashTransactionDetailClient
        initialDetail={cashTransaction}
        actorRole={actor.role}
        locale={locale}
      />
    );
  } catch (err) {
    const message =
      err instanceof FinanceError
        ? locale === "en"
          ? err.message
          : err.messageHiEn
        : "Unable to load cash transaction detail.";

    return (
      <Card className="mx-auto max-w-xl border-red-200">
        <CardHeader>
          <CardTitle className="text-red-700">Cash Transaction Unavailable</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-slate-700">{message}</p>
          <Link
            href="/cash-transactions"
            className="inline-flex min-h-[44px] items-center rounded-xl bg-[#0D47A1] px-4 text-sm font-bold text-white"
          >
            Back to Cash Ledger
          </Link>
        </CardContent>
      </Card>
    );
  }
}
