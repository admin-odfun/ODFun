"use client";

import React, { useEffect, useState } from "react";
import type { UserRole } from "@prisma/client";
import { useRouter } from "next/navigation";
import { KeyRound, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label, Skeleton } from "@/components/ui/primitives";

interface SessionItem {
  id: string;
  deviceName: string | null;
  ipAddress: string | null;
  lastActiveAt: string;
  isCurrent: boolean;
}

interface LoginHistoryItem {
  id: string;
  authMethod: string;
  success: boolean;
  failureReason: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export function SecuritySettingsView({
  locale,
  initialMfaEnabled,
  role,
  mustChangePassword = false,
}: {
  locale: AppLocale;
  initialMfaEnabled: boolean;
  role: UserRole;
  mustChangePassword?: boolean;
}) {
  const router = useRouter();
  const dict = dictionaries[locale];
  const [mfaEnabled, setMfaEnabled] = useState(initialMfaEnabled);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [pendingForceChange, setPendingForceChange] = useState(mustChangePassword);
  const [setupData, setSetupData] = useState<{
    manualSecret: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [mfaError, setMfaError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginHistoryItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);

  async function refreshSecurityData() {
    setLoadingSessions(true);
    try {
      const res = await fetch("/api/v1/auth/sessions");
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions ?? []);
        setLoginHistory(data.loginHistory ?? []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }

  useEffect(() => {
    void refreshSecurityData();
  }, []);

  async function startMfaSetup() {
    setMfaError(null);
    const res = await fetch("/api/v1/auth/mfa/setup", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setMfaError(data?.error?.message ?? "Could not start MFA setup.");
      return;
    }
    setSetupData({ manualSecret: data.manualSecret, qrDataUrl: data.qrDataUrl });
  }

  async function confirmEnableMfa(e: React.FormEvent) {
    e.preventDefault();
    setMfaError(null);
    const res = await fetch("/api/v1/auth/mfa/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: totpCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMfaError(data?.error?.messageHiEn ?? data?.error?.message ?? "Invalid code");
      return;
    }
    setMfaEnabled(true);
    setSetupData(null);
    setTotpCode("");
    setBackupCodes(data.backupCodes ?? []);
  }

  async function handleDisableMfa(e: React.FormEvent) {
    e.preventDefault();
    setMfaError(null);
    const res = await fetch("/api/v1/auth/mfa/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: disablePassword }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMfaError(data?.error?.messageHiEn ?? data?.error?.message ?? "Failed to disable 2FA");
      return;
    }
    setMfaEnabled(false);
    setDisablePassword("");
    setBackupCodes(null);
  }

  async function revokeSession(sessionId: string) {
    const res = await fetch(`/api/v1/auth/sessions/${sessionId}`, { method: "DELETE" });
    if (res.ok) {
      await refreshSecurityData();
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (newPassword !== confirmNewPassword) {
      setPwdError(
        locale === "hi-en"
          ? "नया पासवर्ड और पुष्टि मेल नहीं खाते।"
          : "New password and confirmation do not match."
      );
      return;
    }
    setPwdLoading(true);
    try {
      const res = await fetch("/api/v1/auth/password/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmNewPassword,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setPwdError(
          json?.error?.messageHiEn ?? json?.error?.message ?? "Failed to update password."
        );
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      const wasForced = pendingForceChange || mustChangePassword;
      setPendingForceChange(false);
      setPwdSuccess(
        locale === "hi-en"
          ? "पासवर्ड सफलतापूर्वक बदल गया है और अन्य सत्र हटा दिए गए हैं।"
          : "Password updated successfully and other active sessions revoked."
      );
      await refreshSecurityData();
      if (wasForced) {
        window.location.assign("/settings/security");
        return;
      }
      router.refresh();
    } finally {
      setPwdLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold sm:text-2xl">{dict.security.title}</h1>
        <p className="text-sm text-slate-600">{dict.roles[role]}</p>
      </div>

      {/* Password Change Section */}
      <Card className={pendingForceChange ? "border-red-300 bg-red-50/30" : undefined}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[#0D47A1]" />
            {locale === "hi-en" ? "पासवर्ड बदलें / Change Password" : "Change Password"}
          </CardTitle>
          <CardDescription>
            {pendingForceChange
              ? locale === "hi-en"
                ? "कृपया अपना पहला लॉग-इन पासवर्ड अभी बदलें (कम से कम 10 अक्षर, Uppercase + Lowercase + Digit)।"
                : "Required first-login password update (min 10 chars, uppercase, lowercase, digit)."
              : locale === "hi-en"
                ? "अपना वर्तमान पासवर्ड अपडेट करें। बदलने पर अन्य सक्रिय डिवाइस सत्र समाप्त हो जाएंगे।"
                : "Update your account password. Changing it revokes all other device sessions."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {pwdError && (
            <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-700">
              {pwdError}
            </div>
          )}
          {pwdSuccess && (
            <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-semibold text-emerald-800">
              {pwdSuccess}
            </div>
          )}
          <form onSubmit={handleChangePassword} className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="change-current-pwd">Current Password</Label>
              <Input
                id="change-current-pwd"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="change-new-pwd">New Password</Label>
              <Input
                id="change-new-pwd"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="change-confirm-pwd">Confirm New Password</Label>
              <Input
                id="change-confirm-pwd"
                type="password"
                required
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
              />
            </div>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" disabled={pwdLoading}>
                {pwdLoading ? "Updating..." : "Update Password / पासवर्ड अपडेट करें"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 2FA Section */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-indigo-700" />
              {dict.security.mfaSection}
            </CardTitle>
            <Badge variant={mfaEnabled ? "success" : "warning"}>
              {mfaEnabled ? "Enabled / सक्रिय" : "Disabled / बंद"}
            </Badge>
          </div>
          <CardDescription>
            Protect your account with an authenticator app (Google Authenticator / Authy).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {mfaError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {mfaError}
            </div>
          )}

          {backupCodes && backupCodes.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
              <p className="text-sm font-bold text-amber-900">
                Save these one-time backup codes safely (shown once):
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                {backupCodes.map((c) => (
                  <span key={c} className="rounded bg-white px-2 py-1 border border-amber-200 text-center">
                    {c}
                  </span>
                ))}
              </div>
            </div>
          )}

          {!mfaEnabled && !setupData && (
            <Button onClick={() => void startMfaSetup()}>{dict.security.enableMfa}</Button>
          )}

          {!mfaEnabled && setupData && (
            <div className="space-y-4 rounded-xl border border-slate-200 p-4">
              <p className="text-sm font-medium">
                1. Scan this QR code or enter manual secret in your authenticator app:
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={setupData.qrDataUrl}
                alt="TOTP QR Code"
                className="h-40 w-40 rounded-lg border border-slate-200"
              />
              <p className="font-mono text-xs bg-slate-100 p-2 rounded break-all">
                {setupData.manualSecret}
              </p>
              <form onSubmit={confirmEnableMfa} className="flex flex-col sm:flex-row gap-3">
                <Input
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  required
                />
                <Button type="submit">Verify & Enable</Button>
              </form>
            </div>
          )}

          {mfaEnabled && (
            <form onSubmit={handleDisableMfa} className="flex flex-col sm:flex-row gap-3 items-end">
              <div className="flex-1 w-full">
                <Label htmlFor="disable-pwd">Current password to disable 2FA</Label>
                <Input
                  id="disable-pwd"
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                />
              </div>
              <Button type="submit" variant="destructive">
                {dict.security.disableMfa}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Active Devices & Sessions */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-indigo-700" />
            {dict.security.sessionsSection}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loadingSessions ? (
            <Skeleton className="h-20 w-full" />
          ) : sessions.length === 0 ? (
            <p className="text-sm text-slate-600">No active sessions found.</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-sm">{s.deviceName ?? "Browser Session"}</p>
                    {s.isCurrent && <Badge variant="success">Current</Badge>}
                  </div>
                  <p className="text-xs text-slate-500">
                    IP: {s.ipAddress ?? "unknown"} • Last active:{" "}
                    {new Date(s.lastActiveAt).toLocaleString()}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void revokeSession(s.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {dict.security.revokeSession}
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Login History */}
      <Card>
        <CardHeader>
          <CardTitle>{dict.security.loginHistorySection}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {loginHistory.length === 0 ? (
            <p className="text-sm text-slate-600">No login events recorded yet.</p>
          ) : (
            loginHistory.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <span className="font-semibold">{h.authMethod}</span> •{" "}
                  <span>{h.ipAddress ?? "local"}</span>
                  {h.failureReason && <span className="text-red-700"> ({h.failureReason})</span>}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={h.success ? "success" : "danger"}>
                    {h.success ? "Success" : "Failed"}
                  </Badge>
                  <span className="text-slate-500">
                    {new Date(h.createdAt).toLocaleString()}
                  </span>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
