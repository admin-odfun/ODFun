import { NextResponse } from "next/server";
import { requireAuthGuard } from "@/server/rbac/guards";
import { toFinanceHttpError } from "@/server/finance/errors";
import {
  getWalletSummaryForActor,
  listDirectChildrenCoinAccounts,
} from "@/server/finance/wallet.service";

export async function GET(request: Request) {
  const auth = await requireAuthGuard(request);
  if (!auth.ok) return auth.response;

  const { actor, meta } = auth.ctx;
  const url = new URL(request.url);
  const includeChildren = url.searchParams.get("includeChildren") === "true";

  try {
    const wallet = await getWalletSummaryForActor(actor);
    const directChildren = includeChildren
      ? await listDirectChildrenCoinAccounts(actor)
      : undefined;

    return NextResponse.json({
      wallet,
      ...(directChildren !== undefined ? { directChildren } : {}),
    });
  } catch (err) {
    return toFinanceHttpError(err, meta.requestId);
  }
}
