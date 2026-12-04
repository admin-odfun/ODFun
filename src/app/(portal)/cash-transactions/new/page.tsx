import { redirect } from "next/navigation";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { requirePortalActor } from "@/server/rbac/page-auth";
import { listAuthorizedCounterparties } from "@/server/finance/cash-transaction.service";
import { getWalletSummaryForActor } from "@/server/finance/wallet.service";
import { NewCashTransactionClient } from "@/components/cash/NewCashTransactionClient";

export default async function NewCashTransactionPage() {
  const actor = await requirePortalActor();
  if (actor.role === "PLAYER") {
    redirect("/cash-transactions");
  }

  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";
  const [counterparties, wallet] = await Promise.all([
    listAuthorizedCounterparties(actor),
    getWalletSummaryForActor(actor),
  ]);

  return (
    <NewCashTransactionClient
      actorUsername={actor.username}
      actorRole={actor.role}
      actorCoinBalance={wallet.availableBalance}
      counterparties={counterparties}
      locale={locale}
    />
  );
}
