import type { Metadata } from "next";
import type { AppLocale } from "@/lib/i18n/dictionaries";

export const metadata: Metadata = { title: "कैश लेन-देन एवं रिपोर्ट" };
import { requirePortalActor } from "@/server/rbac/page-auth";
import {
  getCashReportsForActor,
  getCashSummaryForActor,
  listCashTransactionsForActor,
} from "@/server/finance/cash-transaction.service";
import { CashTransactionsClient } from "@/components/cash/CashTransactionsClient";

export default async function CashTransactionsPage() {
  const actor = await requirePortalActor();
  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";

  const [summary, listData, reports] = await Promise.all([
    getCashSummaryForActor(actor),
    listCashTransactionsForActor(actor, { page: 1, limit: 20 }),
    getCashReportsForActor(actor, {}),
  ]);

  return (
    <CashTransactionsClient
      initialSummary={summary}
      initialTransactions={listData.transactions}
      initialPagination={listData.pagination}
      initialReports={reports}
      actorRole={actor.role}
      locale={locale}
    />
  );
}
