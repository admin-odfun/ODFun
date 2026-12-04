import Link from "next/link";
import type { UserRole } from "@prisma/client";
import {
  Activity,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Coins,
  GitFork,
  Percent,
  ScrollText,
  ShieldCheck,
  TrendingUp,
  Trophy,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { CoinAmount } from "@/components/brand/CoinIcon";
import {
  CricketBallSvg,
  CricketBatsCrossedSvg,
  CricketKitHelmetSvg,
  CricketStadiumPitchOverlay,
  CricketWicketsSvg,
} from "@/components/brand/CricketElements";
import { formatTimestampIST, getCategoryLabel } from "@/components/finance/format-helpers";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { getAllowedChildRole } from "@/server/rbac/hierarchy";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";

interface DirectChildPreview {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  status: string;
  balance: string;
  plSharePct: string;
}

interface RecentTxPreview {
  id: string;
  transactionId: string | null;
  transactionRef: string;
  direction: "CREDIT" | "DEBIT";
  category: string;
  amount: string;
  createdAt: string;
}

interface AuditPreview {
  id: string;
  action: string;
  targetType: string;
  actorUsername: string;
  createdAt: string;
}

interface BetPreview {
  id: string;
  betRef: string;
  eventName: string;
  selection: string;
  side: string;
  stake: string;
  status: string;
  playerNetPl: string;
  placedAt: string;
}

const ROLE_DASHBOARD_TITLES: Record<UserRole, { title: string; subtitle: string }> = {
  MASTER_ADMIN: {
    title: "मास्टर एडमिन डैशबोर्ड",
    subtitle: "संपूर्ण प्लेटफ़ॉर्म, कॉइन कोष, P&L सेटलमेंट एवं सिस्टम निगरानी",
  },
  MASTER: {
    title: "मास्टर डैशबोर्ड",
    subtitle: "सुपर एजेंट प्रबंधन, P&L क्षमता आवंटन एवं ब्रांच वित्तीय सारांश",
  },
  SUPER_AGENT: {
    title: "सुपर एजेंट डैशबोर्ड",
    subtitle: "एजेंट प्रबंधन, P&L वितरण सीमा एवं ब्रांच प्रदर्शन",
  },
  AGENT: {
    title: "एजेंट डैशबोर्ड",
    subtitle: "खिलाड़ी प्रबंधन, कॉइन गतिविधि एवं लागू P&L सारांश",
  },
  PLAYER: {
    title: "खिलाड़ी डैशबोर्ड",
    subtitle: "आपका कॉइन वॉलेट, लॉक एक्सपोज़र एवं हाल के बेट परिणाम",
  },
};

export function RoleDashboardView({
  role,
  username,
  locale = "hi-en",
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
  retainedPlNet = "0.0000",
  roleCounts,
  reconciliationStatus = "PASS",
  reconciliationDiscrepancies = 0,
  totalPlSettlementCount = 0,
  directChildren = [],
  recentTransactions = [],
  recentAuditLogs = [],
  recentBets = [],
}: {
  role: UserRole;
  username: string;
  locale?: AppLocale;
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
  retainedPlNet?: string;
  roleCounts?: Record<UserRole, number>;
  reconciliationStatus?: string;
  reconciliationDiscrepancies?: number;
  totalPlSettlementCount?: number;
  directChildren?: DirectChildPreview[];
  recentTransactions?: RecentTxPreview[];
  recentAuditLogs?: AuditPreview[];
  recentBets?: BetPreview[];
}) {
  const dict = dictionaries[locale];
  const childRole = getAllowedChildRole(role);
  const isPlayer = role === "PLAYER";
  const isMasterAdmin = role === "MASTER_ADMIN";
  const hero = ROLE_DASHBOARD_TITLES[role];

  const poolPct = Number(plSharePct) || 0;
  const usedPoolPct = Number(plAllocatedPct) || 0;
  const poolWidth = poolPct > 0 ? Math.min(100, Math.round((usedPoolPct / poolPct) * 100)) : 0;

  return (
    <div className="space-y-6 overflow-x-hidden">
      {/* भूमिका-आधारित शीर्ष बैनर */}
      <div className="relative overflow-hidden rounded-2xl bg-stadium-hero p-5 text-white shadow-md sm:p-6">
        <CricketStadiumPitchOverlay />
        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-extrabold tracking-wider text-amber-300 mb-1">
              <CricketBallSvg className="h-4 w-4" />
              <span>OD Fun प्रबंधन केंद्र • {dict.roles[role]}</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">{hero.title}</h1>
            <p className="text-sm text-slate-200 mt-0.5">{hero.subtitle}</p>
            <p className="text-xs text-slate-300 mt-1">
              सक्रिय खाता: <span className="font-bold text-amber-300">@{username}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <CricketWicketsSvg className="h-9 w-9" />
            <Badge variant={mfaEnabled ? "success" : "warning"}>
              {mfaEnabled ? "2FA सक्रिय" : "2FA बंद"}
            </Badge>
          </div>
        </div>
      </div>

      {/* शीर्ष KPI कार्ड */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-t-4 border-t-amber-500">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">उपलब्ध कॉइन्स</CardTitle>
            <Wallet className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-black tabular-nums text-[#06122E] sm:text-3xl">
              <CoinAmount value={availableBalance} showUnit iconClassName="h-6 w-6" />
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              {isPlayer ? (
                <>
                  <span className="inline-flex items-center gap-1">
                    लॉक: <CoinAmount value={exposureLocked} iconClassName="h-3.5 w-3.5" />
                  </span>
                  <span className="inline-flex items-center gap-1">
                    • उपयोग: <CoinAmount value={coinsUsed} iconClassName="h-3.5 w-3.5" />
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1">
                    प्राप्त: <CoinAmount value={coinsReceived} iconClassName="h-3.5 w-3.5" />
                  </span>
                  <span className="inline-flex items-center gap-1">
                    • ट्रांसफर: <CoinAmount value={coinsAllocated} iconClassName="h-3.5 w-3.5" />
                  </span>
                </>
              )}
            </p>
            <Link
              href="/wallet"
              className="mt-2 inline-flex min-h-[36px] items-center text-xs font-bold text-[#0D47A1] hover:underline"
            >
              वॉलेट खोलें →
            </Link>
          </CardContent>
        </Card>

        {isPlayer ? (
          <>
            <Card className="border-t-4 border-t-red-500">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-bold text-slate-600">लॉक एक्सपोज़र</CardTitle>
                <Trophy className="h-4 w-4 text-red-600" />
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-black tabular-nums text-red-700 sm:text-3xl">
                  <CoinAmount value={exposureLocked} showUnit iconClassName="h-6 w-6" />
                </p>
                <p className="mt-1 text-xs text-slate-500">खुले बेट्स में लॉक कॉइन्स</p>
              </CardContent>
            </Card>

            <Card className="border-t-4 border-t-emerald-600">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-bold text-slate-600">प्राप्त एवं उपयोग कॉइन्स</CardTitle>
                <Coins className="h-4 w-4 text-emerald-700" />
              </CardHeader>
              <CardContent className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">कुल प्राप्त:</span>
                  <span className="font-black text-[#06122E]">
                    <CoinAmount value={coinsReceived} showUnit iconClassName="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">कुल उपयोग:</span>
                  <span className="font-black text-[#06122E]">
                    <CoinAmount value={coinsUsed} showUnit iconClassName="h-3.5 w-3.5" />
                  </span>
                </div>
              </CardContent>
            </Card>
          </>
        ) : (
          <>
            <Card className="border-t-4 border-t-[#0D47A1]">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-bold text-slate-600">
                  {childRole ? `सीधे ${dict.roles[childRole]}` : "सीधे उपयोगकर्ता"}
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <CricketBatsCrossedSvg className="h-5 w-5" />
                  <UserCheck className="h-4 w-4 text-[#0D47A1]" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-black tabular-nums text-[#06122E]">{directChildrenCount}</p>
                <p className="mt-1 text-xs text-slate-500">
                  कुल ब्रांच उपयोगकर्ता: <strong className="text-[#06122E]">{totalDescendantCount}</strong>
                </p>
                <Link
                  href="/users"
                  className="mt-2 inline-flex min-h-[36px] items-center text-xs font-bold text-[#0D47A1] hover:underline"
                >
                  उपयोगकर्ता सूची देखें →
                </Link>
              </CardContent>
            </Card>

            <Card className="border-t-4 border-t-emerald-600">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-bold text-slate-600">P&amp;L शेयर एवं शुद्ध आय</CardTitle>
                <div className="flex items-center gap-1.5">
                  <CricketKitHelmetSvg className="h-5 w-5" />
                  <Percent className="h-4 w-4 text-emerald-700" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-black text-[#06122E]">{plSharePct}%</span>
                  <span className="text-xs font-bold text-slate-500">
                    {isMasterAdmin ? "रूट सीमा" : "प्राप्त हिस्सा"}
                  </span>
                </div>
                {role !== "AGENT" && (
                  <div className="mt-2 space-y-1">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-emerald-600"
                        style={{ width: `${poolWidth}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] font-semibold text-slate-600">
                      <span>आवंटित: {plAllocatedPct}%</span>
                      <span className="text-emerald-700">शेष: {plRemainingPct}%</span>
                    </div>
                  </div>
                )}
                <p className="mt-2 flex items-center justify-between text-xs border-t border-slate-100 pt-1.5">
                  <span className="text-slate-500">शुद्ध P&amp;L:</span>
                  <span className="font-black text-[#06122E]">
                    <CoinAmount value={retainedPlNet} showUnit iconClassName="h-3.5 w-3.5" />
                  </span>
                </p>
              </CardContent>
            </Card>
          </>
        )}

        <Card className="border-t-4 border-t-amber-400">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-bold text-slate-600">खाता सुरक्षा</CardTitle>
            <div className="flex items-center gap-1.5">
              <CricketBallSvg className="h-5 w-5" />
              <ShieldCheck className="h-4 w-4 text-[#0D47A1]" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-lg font-extrabold text-[#06122E]">
              {mfaEnabled ? "TOTP 2FA सक्रिय" : "TOTP 2FA उपलब्ध"}
            </p>
            <Link
              href="/settings/security"
              className="mt-2 inline-flex min-h-[40px] items-center text-sm font-bold text-[#0D47A1] hover:underline"
            >
              2FA व सक्रिय सत्र प्रबंधित करें →
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* MASTER_ADMIN समेकित प्लेटफ़ॉर्म सारांश एवं अलर्ट */}
      {isMasterAdmin && roleCounts && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-black">
                <Users className="h-4 w-4 text-[#0D47A1]" />
                समेकित प्लेटफ़ॉर्म पदानुक्रम संख्या
              </CardTitle>
              <CardDescription>सभी सक्रिय भूमिकाओं की वर्तमान नेटवर्क स्थिति</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold text-slate-500">मास्टर</p>
                <p className="text-2xl font-black text-[#06122E]">{roleCounts.MASTER}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold text-slate-500">सुपर एजेंट</p>
                <p className="text-2xl font-black text-[#06122E]">{roleCounts.SUPER_AGENT}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold text-slate-500">एजेंट</p>
                <p className="text-2xl font-black text-[#06122E]">{roleCounts.AGENT}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold text-slate-500">खिलाड़ी</p>
                <p className="text-2xl font-black text-[#06122E]">{roleCounts.PLAYER}</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-black">
                {reconciliationStatus === "PASS" ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-red-600" />
                )}
                सिस्टम मिलान एवं सेटलमेंट अलर्ट
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">लेजर मिलान स्थिति:</span>
                <Badge variant={reconciliationStatus === "PASS" ? "success" : "danger"}>
                  {reconciliationStatus === "PASS" ? "संतुलित (PASS)" : `विसंगति (${reconciliationDiscrepancies})`}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">सेटल P&amp;L प्रविष्टियाँ:</span>
                <span className="font-black text-[#06122E]">{totalPlSettlementCount}</span>
              </div>
              <Link
                href="/ledger"
                className="inline-flex min-h-[36px] items-center font-bold text-[#0D47A1] hover:underline"
              >
                लेजर व मिलान रिपोर्ट देखें →
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {/* त्वरित कार्य व सीधे डाउनलाइन / बेट्स अनुभाग */}
      {!isPlayer ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>त्वरित वित्तीय एवं नेटवर्क कार्य</CardTitle>
              <CardDescription>
                {childRole ? `${dict.roles[childRole]} खातों के साथ कॉइन, कैश व P&L प्रबंधन` : "वित्तीय एवं खाता प्रबंधन"}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Link
                href="/coins"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-4 text-sm font-extrabold text-[#06122E] hover:brightness-95"
              >
                <Coins className="h-4 w-4" />
                कॉइन भेजें
              </Link>
              <Link
                href="/cash-transactions"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 text-sm font-bold text-emerald-900 hover:bg-emerald-100"
              >
                <Banknote className="h-4 w-4" />
                कैश रिकॉर्ड
              </Link>
              <Link
                href="/pl-shares"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-sm font-bold text-[#06122E] hover:bg-amber-100"
              >
                <Percent className="h-4 w-4 text-amber-700" />
                P&amp;L शेयर ({plSharePct}%)
              </Link>
              <Link
                href="/pl-settlements"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-4 text-sm font-bold text-[#0D47A1] hover:bg-blue-100"
              >
                <TrendingUp className="h-4 w-4" />
                P&amp;L सेटलमेंट
              </Link>
              <Link
                href="/ledger"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-[#06122E] hover:bg-slate-50"
              >
                <ScrollText className="h-4 w-4" />
                खाता बही
              </Link>
              <Link
                href="/hierarchy"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-[#06122E] hover:bg-slate-50"
              >
                <GitFork className="h-4 w-4" />
                नेटवर्क ट्री
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span>{childRole ? `प्रमुख ${dict.roles[childRole]} सूची` : "सीधे उपयोगकर्ता"}</span>
                <Link href="/users" className="text-xs font-bold text-[#0D47A1] hover:underline">
                  सभी देखें →
                </Link>
              </CardTitle>
              <CardDescription>आपकी ब्रांच के नवीनतम सक्रिय डाउनलाइन खाते</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {directChildren.length === 0 ? (
                <p className="text-xs text-slate-500">अभी कोई सीधा डाउनलाइन खाता नहीं बना है।</p>
              ) : (
                directChildren.map((child) => (
                  <div
                    key={child.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#06122E] truncate">@{child.username}</p>
                      <p className="text-[11px] text-slate-500 truncate">{child.fullName}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-black text-[#06122E]">
                        <CoinAmount value={child.balance} showUnit iconClassName="h-3.5 w-3.5" />
                      </p>
                      {child.role !== "PLAYER" && (
                        <p className="text-[11px] font-semibold text-amber-800">
                          P&amp;L: {child.plSharePct}%
                        </p>
                      )}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-[#0D47A1]" />
                {isMasterAdmin ? "हाल की सिस्टम गतिविधियाँ" : "हाल के लेन-देन"}
              </CardTitle>
              <CardDescription>
                {isMasterAdmin ? "नवीनतम ऑडिट एवं सुरक्षा लॉग" : "आपके खाते की नवीनतम लेजर प्रविष्टियाँ"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {isMasterAdmin ? (
                recentAuditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">कोई हाल की गतिविधि उपलब्ध नहीं है।</p>
                ) : (
                  recentAuditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                    >
                      <p className="font-bold text-[#06122E] truncate">{log.action}</p>
                      <p className="text-[11px] text-slate-500">
                        @{log.actorUsername} • {formatTimestampIST(log.createdAt)}
                      </p>
                    </div>
                  ))
                )
              ) : recentTransactions.length === 0 ? (
                <p className="text-xs text-slate-500">अभी कोई हाल का लेन-देन दर्ज नहीं है।</p>
              ) : (
                recentTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#06122E] truncate">
                        {getCategoryLabel(tx.category, locale)}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {formatTimestampIST(tx.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`font-black shrink-0 ${
                        tx.direction === "CREDIT" ? "text-emerald-700" : "text-red-700"
                      }`}
                    >
                      <CoinAmount
                        value={tx.amount}
                        sign={tx.direction === "CREDIT" ? "plus" : "minus"}
                        iconClassName="h-3.5 w-3.5"
                      />
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span>हाल का बेट इतिहास व परिणाम</span>
                <Link href="/wallet" className="text-xs font-bold text-[#0D47A1] hover:underline">
                  बेट लगाएं / देखें →
                </Link>
              </CardTitle>
              <CardDescription>आपके नवीनतम खुले और सेटल बेट्स</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {recentBets.length === 0 ? (
                <p className="text-xs text-slate-500">अभी तक कोई बेट नहीं लगाया गया है।</p>
              ) : (
                recentBets.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#06122E] truncate">
                        {b.eventName} · {b.selection} ({b.side})
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {b.betRef} • {formatTimestampIST(b.placedAt)}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5">
                      <Badge
                        variant={
                          b.status === "WON"
                            ? "success"
                            : b.status === "LOST"
                              ? "danger"
                              : b.status === "OPEN"
                                ? "default"
                                : "warning"
                        }
                      >
                        {b.status === "WON"
                          ? "जीत (WON)"
                          : b.status === "LOST"
                            ? "हार (LOST)"
                            : b.status === "OPEN"
                              ? "खुला (OPEN)"
                              : b.status}
                      </Badge>
                      <p className="font-black text-[#06122E]">
                        <CoinAmount value={b.stake} showUnit iconClassName="h-3.5 w-3.5" />
                      </p>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span>हाल की वॉलेट गतिविधि</span>
                <Link href="/wallet" className="text-xs font-bold text-[#0D47A1] hover:underline">
                  पूरा इतिहास →
                </Link>
              </CardTitle>
              <CardDescription>आपके गेम वॉलेट की नवीनतम कॉइन प्रविष्टियाँ</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {recentTransactions.length === 0 ? (
                <p className="text-xs text-slate-500">अभी कोई वॉलेट गतिविधि दर्ज नहीं है।</p>
              ) : (
                recentTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#06122E] truncate">
                        {getCategoryLabel(tx.category, locale)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {tx.transactionRef} • {formatTimestampIST(tx.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`font-black shrink-0 ${
                        tx.direction === "CREDIT" ? "text-emerald-700" : "text-red-700"
                      }`}
                    >
                      <CoinAmount
                        value={tx.amount}
                        sign={tx.direction === "CREDIT" ? "plus" : "minus"}
                        showUnit
                        iconClassName="h-3.5 w-3.5"
                      />
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
