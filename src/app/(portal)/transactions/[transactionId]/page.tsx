import Link from "next/link";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { requirePortalActor } from "@/server/rbac/page-auth";
import { getTransactionDetailForActor } from "@/server/finance/ledger.service";
import { FinanceError } from "@/server/finance/errors";
import { TransactionDetailClient } from "@/components/finance/TransactionDetailClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default async function TransactionDetailPage({
  params,
}: {
  params: Promise<{ transactionId: string }>;
}) {
  const actor = await requirePortalActor();
  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";
  const { transactionId } = await params;

  try {
    const { transaction } = await getTransactionDetailForActor(actor, transactionId);
    return (
      <TransactionDetailClient
        initialTransaction={transaction}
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
        : "Unable to load transaction detail.";

    return (
      <Card className="mx-auto max-w-xl border-red-200">
        <CardHeader>
          <CardTitle className="text-red-700">Transaction Unavailable</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-slate-700">{message}</p>
          <Link
            href="/ledger"
            className="inline-flex min-h-[44px] items-center rounded-xl bg-[#0D47A1] px-4 text-sm font-bold text-white"
          >
            Return to Ledger
          </Link>
        </CardContent>
      </Card>
    );
  }
}
