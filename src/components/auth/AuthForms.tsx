"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, LogIn, ShieldCheck, KeyRound, Languages } from "lucide-react";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/primitives";

function AuthShell({
  locale,
  onToggleLocale,
  children,
}: {
  locale: AppLocale;
  onToggleLocale: () => void;
  children: React.ReactNode;
}) {
  const dict = dictionaries[locale];
  return (
    <div className="min-h-screen flex flex-col justify-between bg-gradient-to-b from-indigo-950 via-slate-900 to-slate-950 px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-md items-center justify-between text-white">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 font-extrabold text-white shadow">
            OD
          </div>
          <div>
            <p className="text-base font-bold leading-tight">{dict.brand}</p>
            <p className="text-xs text-slate-300">Portal</p>
          </div>
        </Link>
        <button
          type="button"
          onClick={onToggleLocale}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 text-xs font-semibold text-slate-100 hover:bg-slate-700 cursor-pointer"
          aria-label="Toggle language"
        >
          <Languages className="h-4 w-4" />
          {locale === "hi-en" ? "EN" : "हिं/EN"}
        </button>
      </div>

      <main className="mx-auto my-8 w-full max-w-md">{children}</main>

      <footer className="mx-auto w-full max-w-md text-center text-xs text-slate-400">
        OD Fun • Mobile-First Role Portal • Protected Session Auth
      </footer>
    </div>
  );
}

export function LoginForm({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [locale, setLocale] = useState<AppLocale>("hi-en");
  const dict = dictionaries[locale];

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(
          locale === "hi-en"
            ? data?.error?.messageHiEn ?? data?.error?.message ?? "Login failed"
            : data?.error?.message ?? "Login failed"
        );
        return;
      }
      router.push(data.redirectTo);
      router.refresh();
    } catch {
      setError(locale === "hi-en" ? "नेटवर्क त्रुटि। कृपया फिर प्रयास करें।" : "Network error. Please retry.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      locale={locale}
      onToggleLocale={() => setLocale((prev) => (prev === "hi-en" ? "en" : "hi-en"))}
    >
      <Card className="border-slate-800 shadow-2xl">
        <CardHeader>
          <div className="mb-2 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
            <LogIn className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl">{dict.auth.signInTitle}</CardTitle>
          <CardDescription>{dict.auth.signInSubtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="identifier">{dict.auth.identifierLabel}</Label>
              <Input
                id="identifier"
                name="identifier"
                autoComplete="username"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={dict.auth.identifierPlaceholder}
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="password">{dict.auth.passwordLabel}</Label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-semibold text-indigo-700 hover:underline mb-1.5"
                >
                  {dict.auth.forgotPassword}
                </Link>
              </div>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••"
              />
            </div>

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "..." : dict.auth.signInBtn}
            </Button>
          </form>

          <div className="relative my-5">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-slate-200" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-white px-2 text-slate-500">or</span>
            </div>
          </div>

          <a
            href="/api/v1/auth/google"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50"
          >
            {dict.auth.googleSignInBtn}
          </a>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

export function MfaChallengeForm() {
  const router = useRouter();
  const [locale, setLocale] = useState<AppLocale>("hi-en");
  const dict = dictionaries[locale];

  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/v1/auth/mfa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(
          locale === "hi-en"
            ? data?.error?.messageHiEn ?? data?.error?.message ?? "Verification failed"
            : data?.error?.message ?? "Verification failed"
        );
        return;
      }
      router.push(data.redirectTo);
      router.refresh();
    } catch {
      setError(locale === "hi-en" ? "नेटवर्क त्रुटि।" : "Network error.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      locale={locale}
      onToggleLocale={() => setLocale((prev) => (prev === "hi-en" ? "en" : "hi-en"))}
    >
      <Card>
        <CardHeader>
          <div className="mb-2 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl">{dict.auth.mfaTitle}</CardTitle>
          <CardDescription>{dict.auth.mfaSubtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {error}
            </div>
          )}
          <form onSubmit={handleVerify} className="space-y-4">
            <div>
              <Label htmlFor="mfa-code">{dict.auth.mfaCodeLabel}</Label>
              <Input
                id="mfa-code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="text-center text-lg tracking-widest tabular-nums"
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "..." : dict.auth.verifyBtn}
            </Button>
          </form>
          <div className="mt-4 text-center">
            <Link href="/login" className="text-sm font-semibold text-indigo-700 hover:underline">
              {dict.auth.backToLogin}
            </Link>
          </div>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

export function ForgotPasswordForm() {
  const [locale, setLocale] = useState<AppLocale>("hi-en");
  const dict = dictionaries[locale];

  const [identifier, setIdentifier] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/auth/password/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.messageHiEn ?? data?.error?.message ?? "Request failed");
        return;
      }
      setMessage(locale === "hi-en" ? data.messageHiEn : data.message);
    } catch {
      setError("Network error.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      locale={locale}
      onToggleLocale={() => setLocale((prev) => (prev === "hi-en" ? "en" : "hi-en"))}
    >
      <Card>
        <CardHeader>
          <div className="mb-2 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
            <KeyRound className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl">{dict.auth.forgotTitle}</CardTitle>
          <CardDescription>{dict.auth.forgotSubtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          {message && (
            <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
              {message}
            </div>
          )}
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="reset-identifier">{dict.auth.identifierLabel}</Label>
              <Input
                id="reset-identifier"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={dict.auth.identifierPlaceholder}
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "..." : dict.auth.sendResetBtn}
            </Button>
          </form>
          <div className="mt-4 text-center">
            <Link href="/login" className="text-sm font-semibold text-indigo-700 hover:underline">
              {dict.auth.backToLogin}
            </Link>
          </div>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

export function ResetPasswordForm({ initialToken = "" }: { initialToken?: string }) {
  const router = useRouter();
  const [locale, setLocale] = useState<AppLocale>("hi-en");
  const dict = dictionaries[locale];

  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/auth/password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.messageHiEn ?? data?.error?.message ?? "Reset failed");
        return;
      }
      router.push("/login");
    } catch {
      setError("Network error.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      locale={locale}
      onToggleLocale={() => setLocale((prev) => (prev === "hi-en" ? "en" : "hi-en"))}
    >
      <Card>
        <CardHeader>
          <div className="mb-2 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
            <Lock className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl">{dict.auth.resetTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="reset-token">Reset Token</Label>
              <Input
                id="reset-token"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="new-password">{dict.auth.newPasswordLabel}</Label>
              <Input
                id="new-password"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "..." : dict.auth.resetBtn}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
