import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CommissionWorkbenchClient } from "@/components/commissions/CommissionWorkbenchClient";
import { requirePortalActor } from "@/server/rbac/page-auth";

export const metadata: Metadata = {
  title: "कमीशन प्रबंधन | OD Fun",
};

export default async function CommissionsPage() {
  const user = await requirePortalActor();
  if (user.role === "PLAYER") {
    redirect("/player/dashboard");
  }

  return <CommissionWorkbenchClient actorRole={user.role} />;
}
