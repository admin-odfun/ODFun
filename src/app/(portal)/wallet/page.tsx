import type { AppLocale } from "@/lib/i18n/dictionaries";
import { requirePortalActor } from "@/server/rbac/page-auth";
import {
  getWalletSummaryForActor,
  getWalletTransactionsForActor,
  listDirectChildrenCoinAccounts,
} from "@/server/finance/wallet.service";
import { WalletViewClient } from "@/components/finance/WalletViewClient";

export default async function WalletPage() {
  const actor = await requirePortalActor();
  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";

  const [wallet, txData, directChildren] = await Promise.all([
    getWalletSummaryForActor(actor),
    getWalletTransactionsForActor(actor, { page: 1, limit: 20 }),
    listDirectChildrenCoinAccounts(actor),
  ]);

  return (
    <WalletViewClient
      initialWallet={wallet}
      initialTransactions={txData.transactions}
      initialPagination={txData.pagination}
      directChildren={directChildren}
      actorUserId={actor.userId}
      actorRole={actor.role}
      locale={locale}
    />
  );
}
