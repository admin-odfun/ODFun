import { SecuritySettingsView } from "@/components/auth/SecuritySettingsView";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { hasVerifiedMfa } from "@/server/auth/mfa";
import { requirePortalActor } from "@/server/rbac/page-auth";

export default async function SecuritySettingsPage() {
  const actor = await requirePortalActor();
  const mfaEnabled = await hasVerifiedMfa(actor.userId);
  return (
    <SecuritySettingsView
      locale={actor.preferredLocale === "en" ? "en" : ("hi-en" as AppLocale)}
      initialMfaEnabled={mfaEnabled}
      role={actor.role}
    />
  );
}
