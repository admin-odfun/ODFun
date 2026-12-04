/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck, Smartphone, Trophy, Users } from "lucide-react";
import {
  CricketBallSvg,
  CricketBatsCrossedSvg,
  CricketKitHelmetSvg,
  CricketStadiumPitchOverlay,
  CricketWicketsSvg,
} from "@/components/brand/CricketElements";
import { getAuthenticatedActor } from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

export default async function HomePage() {
  const actor = await getAuthenticatedActor();
  if (actor) {
    redirect(ROLE_DASHBOARD_PATH[actor.role]);
  }

  return (
    <div className="min-h-screen text-white relative overflow-hidden">
      <div aria-hidden="true" className="fixed inset-0 z-0 bg-stadium-hero" />
      <CricketStadiumPitchOverlay />

      {/* Top Navigation Header with Official OD Fun Logo */}
      <header className="relative z-10 border-b border-white/10 bg-[#06122E]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            <img
              src="/images/odfun-logo.png"
              alt="OD Fun Logo"
              className="h-11 w-auto object-contain sm:h-13"
            />
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wider text-amber-300 uppercase">
              Play • Bet • Win
            </span>
          </Link>

          <div className="flex items-center gap-3">
            <CricketBallSvg className="hidden sm:block h-7 w-7 animate-bounce [animation-duration:3s]" />
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-5 text-sm font-extrabold text-[#06122E] shadow-md hover:brightness-95"
            >
              Sign In / लॉग-इन
            </Link>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
        {/* Energetic Hero Section */}
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-red-500/40 bg-red-600/20 px-3.5 py-1 text-xs font-extrabold tracking-wide text-amber-300">
              <CricketBallSvg className="h-4 w-4" />
              <span>CRICKET ARENA • MOBILE-FIRST • HINDI-ENGLISH</span>
            </div>

            <h1 className="text-3xl font-black tracking-tight sm:text-5xl leading-[1.1]">
              <span className="text-white">OD Fun — </span>
              <span className="bg-gradient-to-r from-[#FFD12E] via-amber-300 to-red-400 bg-clip-text text-transparent">
                मैदान की एनर्जी,
              </span>{" "}
              <span className="text-white">सुरक्षित Hierarchy कंट्रोल</span>
            </h1>

            <p className="text-base text-slate-200 sm:text-lg max-w-xl">
              Cricket-first speed और stadium-grade security के साथ 6-level network, 2-Step TOTP
              Verification, और तेज़ स्मार्टफोन-फ्रेंडली डैशबोर्ड।
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Link
                href="/login"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-6 text-sm font-extrabold text-[#06122E] shadow-lg hover:brightness-95"
              >
                Portal Sign In / पोर्टल में प्रवेश करें
              </Link>
              <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 min-h-[48px] text-xs font-semibold text-slate-200">
                <CricketWicketsSvg className="h-5 w-5" />
                <span>6-Tier Role Access</span>
              </div>
            </div>
          </div>

          {/* Right Hero Brand Card with Cricket Kit & Trophy */}
          <div className="lg:col-span-5">
            <div className="relative rounded-3xl border border-amber-400/30 bg-[#0A1D47]/80 p-6 shadow-2xl backdrop-blur-sm">
              <div className="flex items-center justify-between mb-4">
                <span className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white">
                  Match & Session Ready
                </span>
                <CricketBatsCrossedSvg className="h-9 w-9" />
              </div>
              <div className="flex justify-center py-2">
                <img
                  src="/images/odfun-logo.png"
                  alt="OD Fun Stadium Crest"
                  className="w-64 max-w-full h-auto drop-shadow-[0_12px_24px_rgba(255,209,46,0.22)]"
                />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex flex-col items-center gap-1">
                  <CricketBallSvg className="h-6 w-6" />
                  <span className="font-bold text-amber-300">Match</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex flex-col items-center gap-1">
                  <CricketWicketsSvg className="h-6 w-6" />
                  <span className="font-bold text-emerald-300">Session</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex flex-col items-center gap-1">
                  <CricketKitHelmetSvg className="h-6 w-6" />
                  <span className="font-bold text-sky-300">Kit Pro</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Cricket Industry Feature Strip */}
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <Smartphone className="h-6 w-6 text-amber-400" />
              <CricketBallSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">360px Mobile-First</h2>
            <p className="mt-1 text-sm text-slate-300">
              Bottom nav, slide drawer और Hindi-English क्लियर कार्ड्स।
            </p>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <Users className="h-6 w-6 text-emerald-400" />
              <CricketBatsCrossedSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">5-Level Hierarchy</h2>
            <p className="mt-1 text-sm text-slate-300">
              Master Admin से Player तक हर branch पूरी तरह isolated।
            </p>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <ShieldCheck className="h-6 w-6 text-sky-400" />
              <CricketWicketsSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">2FA & Session Lock</h2>
            <p className="mt-1 text-sm text-slate-300">
              Argon2id, Google Sign-In, TOTP MFA और device control।
            </p>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <Trophy className="h-6 w-6 text-amber-300" />
              <CricketKitHelmetSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">Cricket Stadium Feel</h2>
            <p className="mt-1 text-sm text-slate-300">
              Play • Bet • Win गोल्ड और क्रिमसन कलर एनर्जी के साथ।
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
