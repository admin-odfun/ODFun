import Link from "next/link";
import type { UserRole } from "@prisma/client";
import { Banknote, Coins, GitFork, Percent, ScrollText, ShieldCheck, TrendingUp, UserCheck, Users, Wallet } from "lucide-react";
import { CoinAmount } from "@/components/brand/CoinIcon";
import {
  CricketBallSvg,
  CricketBatsCrossedSvg,
  CricketKitHelmetSvg,
  CricketStadiumPitchOverlay,
  CricketWicketsSvg,
} from "@/components/brand/CricketElements";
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
  availableBalance = "0.0000",
  exposureLocked = "0.0000",
  coinsReceived = "0.0000",
  coinsAllocated = "0.0000",
  coinsUsed = "0.0000",
  plSharePct = "0.00",
  plAllocatedPct = "0.00",
  plRemainingPct = "0.00",
}: {
  role: UserRole;
  username: string;
  locale: AppLocale;
  directChildrenCount: number;
  totalDescendantCount: number;
  mfaEnabled: boolean;
  availableBalance?: string;
  exposureLocked?: string;
  coinsReceived?: string;
  coinsAllocated?: string;
  coinsUsed?: string;
  plSharePct?: string;
  plAllocatedPct?: string;
  plRemainingPct?: string;
}) {
  const dict = dictionaries[locale];
  const childRole = getAllowedChildRole(role);
  const isPlayer = role === "PLAYER";

  return (
    <div className="space-y-6">
      {/* Energetic Stadium Role Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <CricketStadiumPitchOverlay />
        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300 mb-1">
              <CricketBallSvg className="h-4 w-4" />
              <span>OD Fun Command Arena</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">{dict.roles[role]}</h1>
            <p className="text-sm text-slate-200 mt-0.5">
              Signed in as <span className="font-bold text-amber-300">@{username}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <CricketWicketsSvg className="h-9 w-9" />
            <Badge variant={mfaEnabled ? "success" : "warning"}>
              {mfaEnabled ? "2FA Active / सुरक्षित" : "2FA Optional / बंद"}
            </Badge>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-t-4 border-t-amber-500">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">
              {locale === "en" ? "Available Coins" : "उपलब्ध कॉइन्स / Available Coins"}
            </CardTitle>
            <div className="flex items-center gap-1.5">
              <Wallet className="h-4 w-4 text-amber-600" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-black tabular-nums text-[#06122E] sm:text-3xl">
              <CoinAmount value={availableBalance} showUnit iconClassName="h-6 w-6" />
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              {isPlayer ? (
                <>
                  <span className="inline-flex items-center gap-1">
                    Locked: <CoinAmount value={exposureLocked} iconClassName="h-3.5 w-3.5" />
                  </span>
                  <span className="inline-flex items-center gap-1">
                    • Used: <CoinAmount value={coinsUsed} iconClassName="h-3.5 w-3.5" />
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1">
                    Recv: <CoinAmount value={coinsReceived} iconClassName="h-3.5 w-3.5" />
                  </span>
                  <span className="inline-flex items-center gap-1">
                    • Transferred: <CoinAmount value={coinsAllocated} iconClassName="h-3.5 w-3.5" />
                  </span>
                </>
              )}
            </p>
            <Link
              href="/wallet"
              className="mt-2 inline-flex min-h-[36px] items-center text-xs font-bold text-[#0D47A1] hover:underline"
            >
              {locale === "en" ? "Open Wallet →" : "वॉलेट खोलें →"}
            </Link>
          </CardContent>
        </Card>

        {!isPlayer && (
          <>
            <Card className="border-t-4 border-t-[#0D47A1]">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-bold text-slate-600">
                  Direct Children / सीधे यूज़र्स
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <CricketBatsCrossedSvg className="h-5 w-5" />
                  <UserCheck className="h-4 w-4 text-[#0D47A1]" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-black tabular-nums text-[#06122E]">
                  {directChildrenCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Allowed child role: {childRole ? dict.roles[childRole] : "None"}
                </p>
              </CardContent>
            </Card>

            <Card className="border-t-4 border-t-emerald-600">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-bold text-slate-600">
                  Total Branch Users / कुल डाउनलाइन
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <CricketKitHelmetSvg className="h-5 w-5" />
                  <Users className="h-4 w-4 text-emerald-700" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-black tabular-nums text-[#06122E]">
                  {totalDescendantCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Strict branch isolation enforced on server
                </p>
                <div className="mt-2 space-y-1 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-600">
                      {role === "MASTER_ADMIN" ? "Root P&L Ceiling:" : "Granted P&L Share:"}
                    </span>
                    <Link href="/pl-shares" className="font-black text-[#0D47A1] hover:underline">
                      {plSharePct}%
                    </Link>
                  </div>
                  {role !== "AGENT" && (
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Allocated: {plAllocatedPct}%</span>
                      <span className="font-bold text-emerald-700">Remaining: {plRemainingPct}%</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </>
        )}

        <Card className="border-t-4 border-t-amber-400">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">
              Security / खाता सुरक्षा
            </CardTitle>
            <div className="flex items-center gap-1.5">
              <CricketBallSvg className="h-5 w-5" />
              <ShieldCheck className="h-4 w-4 text-[#0D47A1]" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-lg font-extrabold text-[#06122E]">
              {mfaEnabled ? "TOTP 2FA Enabled" : "TOTP 2FA Available"}
            </p>
            <Link
              href="/settings/security"
              className="mt-2 inline-flex min-h-[40px] items-center text-sm font-bold text-[#0D47A1] hover:underline"
            >
              Manage 2FA & Active Sessions →
            </Link>
          </CardContent>
        </Card>
      </div>

      {!isPlayer && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Coins & Wallet / कॉइन एलोकेशन</CardTitle>
              <CardDescription>
                Allocate coins directly to {childRole ?? "child"} accounts with full double-entry audit trail.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Link
                href="/coins"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-4 text-sm font-extrabold text-[#06122E] hover:brightness-95"
              >
                <Coins className="h-4 w-4" />
                Allocate Coins / कॉइन भेजें
              </Link>
              <Link
                href="/cash-transactions"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 text-sm font-bold text-emerald-900 hover:bg-emerald-100"
              >
                <Banknote className="h-4 w-4" />
                Cash / कैश
              </Link>
              <Link
                href="/ledger"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-[#06122E] hover:bg-slate-50"
              >
                <ScrollText className="h-4 w-4" />
                Ledger / खाता
              </Link>
              <Link
                href="/pl-shares"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-sm font-bold text-[#06122E] hover:bg-amber-100"
              >
                <Percent className="h-4 w-4 text-amber-700" />
                P&amp;L Share ({plSharePct}%)
              </Link>
              <Link
                href="/pl-settlements"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-4 text-sm font-bold text-[#0D47A1] hover:bg-blue-100"
              >
                <TrendingUp className="h-4 w-4" />
                P&amp;L Settlements
              </Link>
            </CardContent>
          </Card>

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
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-4 text-sm font-extrabold text-[#06122E] hover:brightness-95"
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
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-[#06122E] hover:bg-slate-50"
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
