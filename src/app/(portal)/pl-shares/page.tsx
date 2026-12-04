import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "P&L शेयर प्रबंधन" };
import { PlSharesClient } from "@/components/finance/PlSharesClient";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { requirePortalActor } from "@/server/rbac/page-auth";

export default async function PlSharesPage() {
  const actor = await requirePortalActor();
  if (actor.role === "PLAYER") {
    redirect("/player/dashboard");
  }

  return (
    <PlSharesClient
      locale={(actor.preferredLocale === "en" ? "en" : "hi-en") as AppLocale}
    />
  );
}
