"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { UserRole } from "@prisma/client";
import {
  GitFork,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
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
  const isClient = user.role === "CLIENT";

  const navItems: NavItem[] = [
    { href: user.dashboardPath, label: dict.nav.dashboard, icon: LayoutDashboard },
    ...(!isClient
      ? [
          { href: "/users", label: dict.nav.users, icon: Users },
          { href: "/hierarchy", label: dict.nav.hierarchy, icon: GitFork },
        ]
      : []),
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
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-700 text-sm font-extrabold text-white">
            OD
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold truncate">{dict.brand}</p>
            <p className="text-[11px] text-slate-500 truncate">{dict.roles[user.role]}</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Sidebar Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition-colors",
                  active
                    ? "bg-indigo-50 text-indigo-800"
                    : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-3 space-y-2">
          <button
            type="button"
            onClick={toggleLocale}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Languages className="h-4 w-4" />
            <span>{locale === "hi-en" ? "Switch to English" : "हिंदी-English"}</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3.5 text-sm font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>{dict.nav.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col lg:pl-64 pb-20 lg:pb-6">
        {/* Sticky Mobile & Desktop Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 lg:hidden cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{user.fullName}</p>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">@{user.username}</span>
                <Badge>{dict.roles[user.role]}</Badge>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 lg:hidden cursor-pointer"
            >
              <Languages className="h-4 w-4" />
              {locale === "hi-en" ? "EN" : "हिं/EN"}
            </button>
          </div>
        </header>

        {/* Phase 3 Scope Banner */}
        <div className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs font-medium text-indigo-900">
            {dict.phaseNote}
          </div>
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6">{children}</main>
      </div>

      {/* Mobile Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <span className="font-bold text-slate-900">{dict.nav.menu}</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setDrawerOpen(false)}
                    className={cn(
                      "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold",
                      active ? "bg-indigo-50 text-indigo-800" : "text-slate-700 hover:bg-slate-100"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 p-3">
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3.5 text-sm font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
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
        className="fixed bottom-0 inset-x-0 z-40 flex items-center justify-around border-t border-slate-200 bg-white px-2 py-1 lg:hidden"
      >
        {navItems.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-h-[48px] min-w-[64px] flex-col items-center justify-center rounded-xl px-2 text-[11px] font-semibold",
                active ? "text-indigo-700" : "text-slate-600"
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
          className="flex min-h-[48px] min-w-[64px] flex-col items-center justify-center rounded-xl px-2 text-[11px] font-semibold text-slate-600 cursor-pointer"
        >
          <Menu className="h-5 w-5 mb-0.5" />
          <span>{dict.nav.more.split("/")[0].trim()}</span>
        </button>
      </nav>
    </div>
  );
}
