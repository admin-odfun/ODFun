import type { Metadata } from "next";
import type { AppLocale } from "@/lib/i18n/dictionaries";

export const metadata: Metadata = { title: "वित्तीय खाता बही" };
import { requirePortalActor } from "@/server/rbac/page-auth";
import { queryLedgerEntriesForActor } from "@/server/finance/ledger.service";
import { runReconciliationCheck } from "@/server/finance/reconciliation.service";
import { LedgerViewClient } from "@/components/finance/LedgerViewClient";

export default async function LedgerPage() {
  const actor = await requirePortalActor();
  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";

  const [ledgerData, reconData] = await Promise.all([
    queryLedgerEntriesForActor(actor, { page: 1, limit: 25 }),
    actor.role === "MASTER_ADMIN"
      ? runReconciliationCheck({ persistRun: false })
      : Promise.resolve(null),
  ]);

  return (
    <LedgerViewClient
      initialEntries={ledgerData.entries}
      initialPagination={ledgerData.pagination}
      initialReconciliation={reconData}
      actorRole={actor.role}
      locale={locale}
    />
  );
}
