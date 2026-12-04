import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "नेटवर्क ट्री" };
import { HierarchyTreeView } from "@/components/users/HierarchyTreeView";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";
import { requirePortalActor } from "@/server/rbac/page-auth";

export default async function HierarchyPage() {
  const actor = await requirePortalActor();
  if (actor.role === "PLAYER") {
    redirect(ROLE_DASHBOARD_PATH.PLAYER);
  }
  return <HierarchyTreeView />;
}
