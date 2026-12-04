/* eslint-disable @next/next/no-img-element */
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { UserRole } from "@prisma/client";
import {
  Banknote,
  Coins,
  GitFork,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  Percent,
  ScrollText,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { CricketBallSvg, CricketBatsCrossedSvg } from "@/components/brand/CricketElements";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";

export interface PortalUserSummary {
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  preferredLocale: string;
  dashboardPath: string;
  mustChangePassword?: boolean;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function PortalShell({
  user,
  children,
}: {
  user: PortalUserSummary;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [locale, setLocale] = useState<AppLocale>(user.preferredLocale === "en" ? "en" : "hi-en");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const dict = dictionaries[locale];
  const isPlayer = user.role === "PLAYER";

  const navItems: NavItem[] = [
    { href: user.dashboardPath, label: dict.nav.dashboard, icon: LayoutDashboard },
    { href: "/wallet", label: dict.nav.wallet, icon: Wallet },
    ...(!isPlayer
      ? [
          { href: "/coins", label: dict.nav.coins, icon: Coins },
          { href: "/cash-transactions", label: dict.nav.cash, icon: Banknote },
          { href: "/pl-shares", label: dict.nav.plShares, icon: Percent },
          { href: "/pl-settlements", label: dict.nav.plSettlements, icon: TrendingUp },
          { href: "/users", label: dict.nav.users, icon: Users },
          { href: "/hierarchy", label: dict.nav.hierarchy, icon: GitFork },
        ]
      : [{ href: "/cash-transactions", label: dict.nav.cash, icon: Banknote }]),
    { href: "/ledger", label: dict.nav.ledger, icon: ScrollText },
    { href: "/settings/security", label: dict.nav.security, icon: ShieldCheck },
  ];

  async function toggleLocale() {
    const nextLocale: AppLocale = locale === "hi-en" ? "en" : "hi-en";
    setLocale(nextLocale);
    await fetch("/api/v1/auth/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferredLocale: nextLocale }),
    }).catch(() => undefined);
    router.refresh();
  }

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/v1/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-transparent text-[#06122E] flex flex-col lg:flex-row">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 z-20 border-r border-slate-200/90 bg-[#06122E] text-white">
        <div className="flex h-16 items-center gap-2.5 border-b border-white/10 px-4">
          <Link href={user.dashboardPath} className="flex items-center gap-2.5 min-w-0">
            <img
              src="/images/odfun-logo.png"
              alt="OD Fun Logo"
              className="h-10 w-auto object-contain shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-amber-300 truncate">{dict.roles[user.role]}</p>
            </div>
          </Link>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Sidebar Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/cash-transactions"
                ? pathname.startsWith("/cash-transactions")
                : pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-bold transition-colors",
                  active
                    ? "bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] text-[#06122E]"
                    : "text-slate-200 hover:bg-white/10 hover:text-white"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-3 space-y-2">
          <div className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-[11px] text-slate-300">
            <span className="font-semibold">Cricket Arena Mode</span>
            <CricketBatsCrossedSvg className="h-5 w-5" />
          </div>
          <button
            type="button"
            onClick={toggleLocale}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-white/15 px-3.5 text-sm font-semibold text-slate-100 hover:bg-white/10 cursor-pointer"
          >
            <Languages className="h-4 w-4 text-amber-300" />
            <span>{locale === "hi-en" ? "Switch to English" : "हिंदी-English"}</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3.5 text-sm font-semibold text-red-300 hover:bg-red-500/20 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>{dict.nav.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col lg:pl-64 pb-20 lg:pb-6">
        {/* Sticky Mobile & Desktop Top Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 text-[#06122E] hover:bg-slate-100 lg:hidden cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Link href={user.dashboardPath} className="lg:hidden shrink-0">
              <img
                src="/images/odfun-logo.png"
                alt="OD Fun Logo"
                className="h-9 w-auto object-contain"
              />
            </Link>
            <div className="min-w-0">
              <p className="text-sm font-extrabold truncate text-[#06122E]">{user.fullName}</p>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">@{user.username}</span>
                <Badge>{dict.roles[user.role]}</Badge>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <CricketBallSvg className="hidden sm:block h-6 w-6" />
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#06122E] hover:bg-slate-50 lg:hidden cursor-pointer"
            >
              <Languages className="h-4 w-4 text-[#0D47A1]" />
              {locale === "hi-en" ? "EN" : "हिं/EN"}
            </button>
          </div>
        </header>

        {/* Phase Scope Banner + First-Login Password Change Alert */}
        <div className="relative z-10 mx-auto w-full max-w-6xl space-y-2 px-4 pt-4 sm:px-6">
          <div className="rounded-xl border border-amber-300/70 bg-amber-50/90 px-4 py-2.5 text-xs font-semibold text-[#06122E]">
            {dict.phaseNote}
          </div>
          {user.mustChangePassword && (
            <div
              data-testid="force-password-change-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-800"
            >
              <span>
                {locale === "hi-en"
                  ? "पहली बार लॉग-इन: सुरक्षा के लिए कृपया अपना पासवर्ड बदलें / Please change your initial password."
                  : "First-login security requirement: please update your initial password."}
              </span>
              <Link
                href="/settings/security?forcePasswordChange=1"
                className="rounded-lg bg-red-700 px-3 py-1.5 text-white hover:bg-red-800"
              >
                Change Password →
              </Link>
            </div>
          )}
        </div>

        <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6">{children}</main>
      </div>

      {/* Mobile Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-[#06122E]/60"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-[#06122E] text-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
              <img
                src="/images/odfun-logo.png"
                alt="OD Fun Logo"
                className="h-9 w-auto object-contain"
              />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-200 hover:bg-white/10 cursor-pointer"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active =
              item.href === "/cash-transactions"
                ? pathname.startsWith("/cash-transactions")
                : pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setDrawerOpen(false)}
                    className={cn(
                      "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-bold",
                      active
                        ? "bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] text-[#06122E]"
                        : "text-slate-200 hover:bg-white/10"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="border-t border-white/10 p-3">
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3.5 text-sm font-bold text-red-300 hover:bg-red-500/20 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                <span>{dict.nav.logout}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Fixed Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed bottom-0 inset-x-0 z-40 flex items-center justify-around border-t border-slate-200 bg-white/95 backdrop-blur px-2 py-1 lg:hidden"
      >
        {navItems.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-h-[48px] min-w-[64px] flex-col items-center justify-center rounded-xl px-2 text-[11px] font-bold",
                active ? "text-[#0D47A1]" : "text-slate-600"
              )}
            >
              <Icon className="h-5 w-5 mb-0.5" />
              <span className="truncate max-w-[76px]">{item.label.split("/")[0].trim()}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-h-[48px] min-w-[64px] flex-col items-center justify-center rounded-xl px-2 text-[11px] font-bold text-slate-600 cursor-pointer"
        >
          <Menu className="h-5 w-5 mb-0.5" />
          <span>{dict.nav.more.split("/")[0].trim()}</span>
        </button>
      </nav>
    </div>
  );
}
