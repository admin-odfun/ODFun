import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "P&L सेटलमेंट एवं रिपोर्ट" };
import { PlSettlementsView } from "@/components/finance/PlSettlementsView";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { requirePortalActor } from "@/server/rbac/page-auth";

export default async function PlSettlementsPage() {
  const actor = await requirePortalActor();
  if (actor.role === "PLAYER") {
    redirect("/player/dashboard");
  }

  return (
    <PlSettlementsView
      locale={(actor.preferredLocale === "en" ? "en" : "hi-en") as AppLocale}
      actorRole={actor.role}
      actorUsername={actor.username}
    />
  );
}
