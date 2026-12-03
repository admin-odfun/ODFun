import Link from "next/link";
import type { UserRole } from "@prisma/client";
import { GitFork, ShieldCheck, UserCheck, Users } from "lucide-react";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { getAllowedChildRole } from "@/server/rbac/hierarchy";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";

export function RoleDashboardView({
  role,
  username,
  locale,
  directChildrenCount,
  totalDescendantCount,
  mfaEnabled,
}: {
  role: UserRole;
  username: string;
  locale: AppLocale;
  directChildrenCount: number;
  totalDescendantCount: number;
  mfaEnabled: boolean;
}) {
  const dict = dictionaries[locale];
  const childRole = getAllowedChildRole(role);
  const isClient = role === "CLIENT";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            {dict.roles[role]}
          </h1>
          <p className="text-sm text-slate-600">
            Signed in as <span className="font-semibold">@{username}</span>
          </p>
        </div>
        <Badge variant={mfaEnabled ? "success" : "warning"}>
          {mfaEnabled ? "2FA Active / सुरक्षित" : "2FA Optional / बंद"}
        </Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {!isClient && (
          <>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-600">
                  Direct Children / सीधे यूज़र्स
                </CardTitle>
                <UserCheck className="h-4 w-4 text-indigo-700" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-extrabold tabular-nums">{directChildrenCount}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Allowed child role: {childRole ? dict.roles[childRole] : "None"}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-600">
                  Total Branch Users / कुल डाउनलाइन
                </CardTitle>
                <Users className="h-4 w-4 text-emerald-700" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-extrabold tabular-nums">{totalDescendantCount}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Strict branch isolation enforced on server
                </p>
              </CardContent>
            </Card>
          </>
        )}

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-semibold text-slate-600">
              Security / खाता सुरक्षा
            </CardTitle>
            <ShieldCheck className="h-4 w-4 text-indigo-700" />
          </CardHeader>
          <CardContent>
            <p className="text-lg font-bold">{mfaEnabled ? "TOTP 2FA Enabled" : "TOTP 2FA Available"}</p>
            <Link
              href="/settings/security"
              className="mt-2 inline-flex min-h-[40px] items-center text-sm font-semibold text-indigo-700 hover:underline"
            >
              Manage 2FA & Active Sessions →
            </Link>
          </CardContent>
        </Card>
      </div>

      {!isClient && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Hierarchy & User Management</CardTitle>
              <CardDescription>
                Create direct {childRole ?? "child"} accounts and manage status in your branch.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link
                href="/users"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-indigo-700 px-4 text-sm font-semibold text-white hover:bg-indigo-800"
              >
                <Users className="h-4 w-4" />
                Open Users / यूज़र्स खोलें
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Network Tree / नेटवर्क ट्री</CardTitle>
              <CardDescription>
                Inspect your scoped downward hierarchy tree without cross-branch leakage.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link
                href="/hierarchy"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50"
              >
                <GitFork className="h-4 w-4" />
                View Network Tree
              </Link>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
