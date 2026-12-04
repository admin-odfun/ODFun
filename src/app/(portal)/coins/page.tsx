import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "कॉइन वॉलेट ट्रांसफर" };
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";
import { requirePortalActor } from "@/server/rbac/page-auth";
import {
  getWalletSummaryForActor,
  listDirectChildrenCoinAccounts,
} from "@/server/finance/wallet.service";
import { listCoinAllocationsForActor } from "@/server/finance/coin-allocation.service";
import { CoinAllocationClient } from "@/components/finance/CoinAllocationClient";

export default async function CoinsPage({
  searchParams,
}: {
  searchParams?: Promise<{ target?: string }>;
}) {
  const actor = await requirePortalActor();
  if (actor.role === "PLAYER") {
    redirect(ROLE_DASHBOARD_PATH.PLAYER);
  }

  const locale: AppLocale = actor.preferredLocale === "en" ? "en" : "hi-en";
  const resolvedParams = searchParams ? await searchParams : undefined;
  const requestedTargetId = resolvedParams?.target?.trim();

  const [wallet, directChildren, allocationsData] = await Promise.all([
    getWalletSummaryForActor(actor),
    listDirectChildrenCoinAccounts(actor),
    listCoinAllocationsForActor(actor, { page: 1, limit: 20 }),
  ]);

  const initialTargetUserId = directChildren.some((c) => c.id === requestedTargetId)
    ? requestedTargetId
    : undefined;

  return (
    <CoinAllocationClient
      initialWallet={wallet}
      initialChildren={directChildren}
      initialAllocations={allocationsData.allocations}
      initialTargetUserId={initialTargetUserId}
      actorUserId={actor.userId}
      locale={locale}
    />
  );
}
