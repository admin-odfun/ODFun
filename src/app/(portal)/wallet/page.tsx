import type { Metadata } from "next";
import type { AppLocale } from "@/lib/i18n/dictionaries";

export const metadata: Metadata = { title: "कॉइन वॉलेट" };
import { requirePortalActor } from "@/server/rbac/page-auth";
import {
  getWalletSummaryForActor,
  getWalletTransactionsForActor,
  listDirectChildrenCoinAccounts,
} from "@/server/finance/wallet.service";
import { listCoinSupplyHistory } from "@/server/finance/coin-supply.service";
import { WalletViewClient } from "@/components/finance/WalletViewClient";

export default async function WalletPage() {
  const actor = await requirePortalActor();
  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";

  const [wallet, txData, directChildren, supplyData] = await Promise.all([
    getWalletSummaryForActor(actor),
    getWalletTransactionsForActor(actor, { page: 1, limit: 20 }),
    listDirectChildrenCoinAccounts(actor),
    actor.role === "MASTER_ADMIN"
      ? listCoinSupplyHistory(actor, { page: 1, limit: 15 })
      : Promise.resolve(null),
  ]);

  return (
    <WalletViewClient
      initialWallet={wallet}
      initialTransactions={txData.transactions}
      initialPagination={txData.pagination}
      directChildren={directChildren}
      initialSupplyData={supplyData}
      actorUserId={actor.userId}
      actorRole={actor.role}
      locale={locale}
    />
  );
}
