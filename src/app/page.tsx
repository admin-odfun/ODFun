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

      {/* शीर्ष नेविगेशन हेडर */}
      <header className="relative z-10 border-b border-white/10 bg-[#06122E]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            <img
              src="/images/odfun-logo.png"
              alt="OD Fun लोगो"
              className="h-11 w-auto object-contain sm:h-13"
            />
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wider text-amber-300">
              खेल • कॉइन • जीत
            </span>
          </Link>

          <div className="flex items-center gap-3">
            <CricketBallSvg className="hidden sm:block h-7 w-7 animate-bounce [animation-duration:3s]" />
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-5 text-sm font-extrabold text-[#06122E] shadow-md hover:brightness-95"
            >
              लॉग-इन करें
            </Link>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
        {/* मुख्य हीरो अनुभाग */}
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-red-500/40 bg-red-600/20 px-3.5 py-1 text-xs font-extrabold tracking-wide text-amber-300">
              <CricketBallSvg className="h-4 w-4" />
              <span>क्रिकेट एरीना • मोबाइल-प्रथम • पूर्ण हिंदी पोर्टल</span>
            </div>

            <h1 className="text-3xl font-black tracking-tight sm:text-5xl leading-[1.15]">
              <span className="text-white">OD Fun — </span>
              <span className="bg-gradient-to-r from-[#FFD12E] via-amber-300 to-red-400 bg-clip-text text-transparent">
                मैदान की ऊर्जा,
              </span>{" "}
              <span className="text-white">सुरक्षित नेटवर्क नियंत्रण</span>
            </h1>

            <p className="text-base text-slate-200 sm:text-lg max-w-xl">
              तेज़ क्रिकेट-प्रथम अनुभव और उच्च-स्तरीय सुरक्षा के साथ 5-स्तरीय नेटवर्क, दो-चरणीय 2FA
              सत्यापन, कॉइन वॉलेट एवं पारदर्शी P&amp;L प्रबंधन।
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Link
                href="/login"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-6 text-sm font-extrabold text-[#06122E] shadow-lg hover:brightness-95"
              >
                पोर्टल में प्रवेश करें
              </Link>
              <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 min-h-[48px] text-xs font-semibold text-slate-200">
                <CricketWicketsSvg className="h-5 w-5" />
                <span>5-स्तरीय पदानुक्रम</span>
              </div>
            </div>
          </div>

          {/* दायाँ ब्रांड कार्ड */}
          <div className="lg:col-span-5">
            <div className="relative rounded-3xl border border-amber-400/30 bg-[#0A1D47]/80 p-6 shadow-2xl backdrop-blur-sm">
              <div className="flex items-center justify-between mb-4">
                <span className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-extrabold tracking-wider text-white">
                  मैच एवं सेशन तैयार
                </span>
                <CricketBatsCrossedSvg className="h-9 w-9" />
              </div>
              <div className="flex justify-center py-2">
                <img
                  src="/images/odfun-logo.png"
                  alt="OD Fun प्रतीक चिह्न"
                  className="w-64 max-w-full h-auto drop-shadow-[0_12px_24px_rgba(255,209,46,0.22)]"
                />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex flex-col items-center gap-1">
                  <CricketBallSvg className="h-6 w-6" />
                  <span className="font-bold text-amber-300">मैच</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex flex-col items-center gap-1">
                  <CricketWicketsSvg className="h-6 w-6" />
                  <span className="font-bold text-emerald-300">सेशन</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex flex-col items-center gap-1">
                  <CricketKitHelmetSvg className="h-6 w-6" />
                  <span className="font-bold text-sky-300">कॉइन वॉलेट</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* मुख्य विशेषताएँ */}
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <Smartphone className="h-6 w-6 text-amber-400" />
              <CricketBallSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">मोबाइल-प्रथम डिज़ाइन</h2>
            <p className="mt-1 text-sm text-slate-300">
              बॉटम नेविगेशन, स्लाइड मेन्यू और हर स्क्रीन पर स्पष्ट हिंदी कार्ड।
            </p>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <Users className="h-6 w-6 text-emerald-400" />
              <CricketBatsCrossedSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">5-स्तरीय पदानुक्रम</h2>
            <p className="mt-1 text-sm text-slate-300">
              मास्टर एडमिन से खिलाड़ी तक हर ब्रांच पूरी तरह पृथक और सुरक्षित।
            </p>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <ShieldCheck className="h-6 w-6 text-sky-400" />
              <CricketWicketsSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">2FA और सत्र सुरक्षा</h2>
            <p className="mt-1 text-sm text-slate-300">
              Argon2id एन्क्रिप्शन, TOTP 2FA और सक्रिय डिवाइस नियंत्रण।
            </p>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#0A1D47]/75 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between mb-3">
              <Trophy className="h-6 w-6 text-amber-300" />
              <CricketKitHelmetSvg className="h-6 w-6 opacity-90" />
            </div>
            <h2 className="font-bold text-white">संपूर्ण कॉइन व P&amp;L</h2>
            <p className="mt-1 text-sm text-slate-300">
              डबल-एंट्री खाता बही, कैश रिकॉर्ड और स्वचालित P&amp;L सेटलमेंट।
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
