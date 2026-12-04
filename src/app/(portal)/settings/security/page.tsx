import type { Metadata } from "next";
import { SecuritySettingsView } from "@/components/auth/SecuritySettingsView";

export const metadata: Metadata = { title: "खाता सुरक्षा सेटिंग्स" };
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { hasVerifiedMfa } from "@/server/auth/mfa";
import { requirePortalActor } from "@/server/rbac/page-auth";

export default async function SecuritySettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ forcePasswordChange?: string }>;
}) {
  const actor = await requirePortalActor();
  const [mfaEnabled, resolvedSearch] = await Promise.all([
    hasVerifiedMfa(actor.userId),
    searchParams,
  ]);
  return (
    <SecuritySettingsView
      locale={actor.preferredLocale === "en" ? "en" : ("hi-en" as AppLocale)}
      initialMfaEnabled={mfaEnabled}
      role={actor.role}
      mustChangePassword={
        Boolean(actor.mustChangePassword) || resolvedSearch.forcePasswordChange === "1"
      }
    />
  );
}
