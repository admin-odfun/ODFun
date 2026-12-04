import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "उपयोगकर्ता प्रबंधन" };
import { UsersManagementView } from "@/components/users/UsersManagementView";
import type { AppLocale } from "@/lib/i18n/dictionaries";
import { getAllowedChildRole, ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";
import { requirePortalActor } from "@/server/rbac/page-auth";

export default async function UsersPage() {
  const actor = await requirePortalActor();
  if (actor.role === "PLAYER") {
    redirect(ROLE_DASHBOARD_PATH.PLAYER);
  }
  return (
    <UsersManagementView
      locale={actor.preferredLocale === "en" ? "en" : ("hi-en" as AppLocale)}
      actorRole={actor.role}
      actorUsername={actor.username}
      allowedChildRole={getAllowedChildRole(actor.role)}
    />
  );
}
