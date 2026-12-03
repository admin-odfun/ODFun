import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck, Smartphone, Users } from "lucide-react";
import { getAuthenticatedActor } from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

export default async function HomePage() {
  const actor = await getAuthenticatedActor();
  if (actor) {
    redirect(ROLE_DASHBOARD_PATH[actor.role]);
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-950 via-slate-900 to-slate-950 text-white">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 font-extrabold">
            OD
          </div>
          <span className="text-lg font-bold tracking-tight">OD Fun</span>
        </div>
        <Link
          href="/login"
          className="inline-flex min-h-[44px] items-center rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          Sign In / लॉग-इन
        </Link>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-20">
        <div className="max-w-2xl space-y-5">
          <span className="inline-flex items-center rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-200">
            Mobile-First • Hindi-English • Role-Based
          </span>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl">
            OD Fun — सुरक्षित और तेज़ Multi-Level Management Platform
          </h1>
          <p className="text-base text-slate-300 sm:text-lg">
            6-level hierarchy isolation, TOTP 2-Step Verification, and clean mobile-first
            operations designed for smartphones, tablets, and desktops.
          </p>
          <div className="pt-2 flex flex-wrap gap-3">
            <Link
              href="/login"
              className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-white px-6 text-sm font-bold text-slate-950 hover:bg-slate-100"
            >
              Portal Sign In / पोर्टल में प्रवेश करें
            </Link>
          </div>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <Smartphone className="h-6 w-6 text-indigo-400 mb-3" />
            <h2 className="font-bold">Mobile-First UI</h2>
            <p className="mt-1 text-sm text-slate-400">
              360px+ responsive layout with bottom navigation, drawer, and Hindi-English clarity.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <Users className="h-6 w-6 text-emerald-400 mb-3" />
            <h2 className="font-bold">6-Level Hierarchy</h2>
            <p className="mt-1 text-sm text-slate-400">
              Strict server-side branch isolation from Master Admin down to Client / Player.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <ShieldCheck className="h-6 w-6 text-amber-400 mb-3" />
            <h2 className="font-bold">2FA & Session Control</h2>
            <p className="mt-1 text-sm text-slate-400">
              Argon2id passwords, Google Sign-In, TOTP MFA, device revocation, and audit logs.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
