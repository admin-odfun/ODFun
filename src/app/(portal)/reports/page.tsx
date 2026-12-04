import type { Metadata } from "next";
import { FinancialReportsClient } from "@/components/reports/FinancialReportsClient";
import { requirePortalActor } from "@/server/rbac/page-auth";

export const metadata: Metadata = {
  title: "वित्तीय रिपोर्ट्स | OD Fun",
};

export default async function ReportsPage() {
  const actor = await requirePortalActor();
  return <FinancialReportsClient actorRole={actor.role} />;
}
