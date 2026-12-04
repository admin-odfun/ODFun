"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { UserRole, UserStatus } from "@prisma/client";
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Copy,
  Eye,
  KeyRound,
  Plus,
  Search,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { CoinAmount } from "@/components/brand/CoinIcon";
import { formatTimestampIST } from "@/components/finance/format-helpers";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/primitives";

const ALL_ROLES_ORDERED: UserRole[] = [
  "MASTER_ADMIN",
  "MASTER",
  "SUPER_AGENT",
  "AGENT",
  "PLAYER",
];

interface DownlineItem {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  parentId: string | null;
  createdBy: string | null;
  createdAt: string;
  parent?: { id: string; username: string; role: UserRole } | null;
  creator?: { id: string; username: string; role: UserRole } | null;
  credential?: { mustChangePassword: boolean; passwordUpdatedAt: string } | null;
}

interface UserDetailPayload {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  parent: { id: string; username: string; role: UserRole } | null;
  creator: { id: string; username: string; role: UserRole } | null;
  credential: { passwordUpdatedAt: string; mustChangePassword: boolean } | null;
  account: {
    availableCoins: string;
    allocatedCoinsTotal: string;
    walletBalance: string;
    exposureLocked: string;
  } | null;
  entitlements?: Array<{
    plSharePct: string;
    effectiveFrom: string;
  }>;
}

export function UsersManagementView({
  locale,
  actorRole,
  actorUsername,
  allowedChildRole,
}: {
  locale: AppLocale;
  actorRole: UserRole;
  actorUsername: string;
  allowedChildRole: UserRole | null;
}) {
  const dict = dictionaries[locale];
  const isHi = locale !== "en";

  const actorLevel = ALL_ROLES_ORDERED.indexOf(actorRole);
  const filterableRoles = ALL_ROLES_ORDERED.filter((_, idx) => idx > actorLevel);

  const [items, setItems] = useState<DownlineItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [selectedRole, setSelectedRole] = useState<UserRole | "">(allowedChildRole ?? "");
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdNotice, setCreatedNotice] = useState<{
    username: string;
    role: UserRole;
    fullName: string;
    mustChangePassword: boolean;
  } | null>(null);

  // User details modal
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailUser, setDetailUser] = useState<UserDetailPayload | null>(null);

  // Status confirmation dialog
  const [statusConfirmTarget, setStatusConfirmTarget] = useState<{
    user: DownlineItem;
    nextStatus: UserStatus;
  } | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);

  // Password reset dialog
  const [resetConfirmTarget, setResetConfirmTarget] = useState<DownlineItem | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetResult, setResetResult] = useState<{
    username: string;
    resetPath: string;
    expiresAt: string;
  } | null>(null);

  const loadUsers = useCallback(
    async (q: string, rFilter: string, sFilter: string, page = 1) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: String(page), limit: "20" });
        if (q.trim()) params.set("search", q.trim());
        if (rFilter) params.set("role", rFilter);
        if (sFilter) params.set("status", sFilter);

        const res = await fetch(`/api/v1/users?${params.toString()}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error?.messageHiEn ?? data?.error?.message ?? "Failed to load users");
          return;
        }
        setItems(data.items ?? []);
        if (data.pagination) setPagination(data.pagination);
      } catch {
        setError("Network error while loading users.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadUsers(search, roleFilter, statusFilter, 1);
    }, 200);
    return () => clearTimeout(timer);
  }, [search, roleFilter, statusFilter, loadUsers]);

  async function handleCreateChild(e: React.FormEvent) {
    e.preventDefault();
    if (!allowedChildRole || !selectedRole) return;
    setFormError(null);

    if (password !== confirmPassword) {
      setFormError(
        isHi
          ? "Initial Password और Confirm Password मेल नहीं खाते।"
          : "Initial password and confirm password do not match."
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          fullName,
          phone: phone.trim() ? phone.trim() : null,
          email: email.trim() ? email.trim() : null,
          password,
          confirmPassword,
          role: selectedRole,
          preferredLocale: locale,
          mustChangePassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data?.error?.messageHiEn ?? data?.error?.message ?? "Failed to create user");
        return;
      }

      setCreatedNotice({
        username: data.user.username,
        role: data.user.role,
        fullName: data.user.fullName,
        mustChangePassword: Boolean(data.user.mustChangePassword),
      });
      // Immediately clear sensitive password values from component state
      setUsername("");
      setFullName("");
      setPhone("");
      setEmail("");
      setPassword("");
      setConfirmPassword("");
      setMustChangePassword(false);
      setShowCreate(false);
      await loadUsers(search, roleFilter, statusFilter, 1);
    } catch {
      setFormError("Network error.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenDetails(userId: string) {
    setDetailLoading(true);
    setDetailUser(null);
    try {
      const res = await fetch(`/api/v1/users/${userId}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.user) {
        setDetailUser(data.user);
      }
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleConfirmedStatusUpdate() {
    if (!statusConfirmTarget) return;
    setStatusSubmitting(true);
    try {
      const res = await fetch(`/api/v1/users/${statusConfirmTarget.user.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: statusConfirmTarget.nextStatus }),
      });
      if (res.ok) {
        setStatusConfirmTarget(null);
        await loadUsers(search, roleFilter, statusFilter, pagination.page);
      }
    } finally {
      setStatusSubmitting(false);
    }
  }

  async function handleInitiatePasswordReset() {
    if (!resetConfirmTarget) return;
    setResetSubmitting(true);
    try {
      const res = await fetch(`/api/v1/users/${resetConfirmTarget.id}/password-reset`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.messageHiEn ?? data?.error?.message ?? "Password reset failed");
        setResetConfirmTarget(null);
        return;
      }
      setResetResult({
        username: data.targetUser.username,
        resetPath: data.resetPath,
        expiresAt: data.expiresAt,
      });
      setResetConfirmTarget(null);
    } finally {
      setResetSubmitting(false);
    }
  }

  const statusBadge = (status: UserStatus) => {
    if (status === "ACTIVE") return <Badge variant="success">{dict.users.statusActive}</Badge>;
    if (status === "SUSPENDED") return <Badge variant="warning">{dict.users.statusSuspended}</Badge>;
    if (status === "LOCKED") return <Badge variant="danger">{dict.users.statusLocked}</Badge>;
    return <Badge variant="neutral">{dict.users.statusBetLocked}</Badge>;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-[#06122E] sm:text-2xl">
            {dict.users.title}
          </h1>
          <p className="text-sm text-slate-600">{dict.users.subtitle}</p>
        </div>
        {allowedChildRole && (
          <Button
            data-testid="toggle-create-user-btn"
            variant="gold"
            onClick={() => {
              setFormError(null);
              setShowCreate((v) => !v);
            }}
          >
            <Plus className="h-4 w-4" />
            {dict.users.createChildBtn} ({allowedChildRole})
          </Button>
        )}
      </div>

      {/* One-time Account Creation Success Confirmation */}
      {createdNotice && (
        <Card
          data-testid="user-created-confirmation"
          className="border-emerald-300 bg-emerald-50/80"
        >
          <CardContent className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-sm text-emerald-950">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              <div>
                <p className="font-extrabold">
                  {isHi ? "नया अकाउंट सफलतापूर्वक बना:" : "Account Created Successfully:"}{" "}
                  <span className="font-mono">@{createdNotice.username}</span> ({dict.roles[createdNotice.role]})
                </p>
                <p className="text-xs text-emerald-800">
                  Parent: @{actorUsername} •{" "}
                  {createdNotice.mustChangePassword
                    ? "Password update required on first login."
                    : "Active immediately with initial password."}{" "}
                  Share credentials securely out-of-band; passwords are encrypted with Argon2id and will not be shown again.
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCreatedNotice(null)}
            >
              Dismiss
            </Button>
          </CardContent>
        </Card>
      )}

      {/* One-time Admin Password Reset Link Card */}
      {resetResult && (
        <Card
          data-testid="admin-reset-result-card"
          className="border-amber-300 bg-amber-50/90"
        >
          <CardContent className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1 text-sm text-[#06122E]">
              <p className="font-extrabold">
                Password Reset Link Ready for @{resetResult.username}
              </p>
              <p className="break-all font-mono text-xs text-slate-800">
                {typeof window !== "undefined"
                  ? `${window.location.origin}${resetResult.resetPath}`
                  : resetResult.resetPath}
              </p>
              <p className="text-[11px] text-slate-600">
                Single-use token expires at {formatTimestampIST(resetResult.expiresAt)}. Old sessions revoke automatically on completion.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const full =
                    typeof window !== "undefined"
                      ? `${window.location.origin}${resetResult.resetPath}`
                      : resetResult.resetPath;
                  void navigator.clipboard?.writeText(full);
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                Copy
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setResetResult(null)}
              >
                Close
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Create User Form */}
      {showCreate && allowedChildRole && (
        <Card className="border-indigo-200" data-testid="create-user-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-indigo-700" />
              New {dict.roles[allowedChildRole]}
            </CardTitle>
            <CardDescription>
              {isHi
                ? "केवल आपके सीधे अगले डायरेक्ट चाइल्ड रोल का अकाउंट बनेगा (0 कॉइन बैलेंस के साथ)।"
                : "Created strictly as your immediate direct child with zero initial financial balance."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {formError && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800"
              >
                {formError}
              </div>
            )}
            <form onSubmit={handleCreateChild} className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="child-username">Username *</Label>
                <Input
                  id="child-username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. master_south"
                />
              </div>

              <div>
                <Label htmlFor="child-role-select">Authorized Role *</Label>
                <select
                  id="child-role-select"
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value as UserRole)}
                  className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-[#06122E]"
                >
                  <option value={allowedChildRole}>{dict.roles[allowedChildRole]}</option>
                </select>
              </div>

              <div>
                <Label htmlFor="child-fullname">Full Name / पूरा नाम *</Label>
                <Input
                  id="child-fullname"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                />
              </div>

              <div>
                <Label htmlFor="child-phone">Phone (Optional)</Label>
                <Input
                  id="child-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                />
              </div>

              <div>
                <Label htmlFor="child-email">Email (Optional)</Label>
                <Input
                  id="child-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@example.com"
                />
              </div>

              <div className="hidden sm:block" />

              <div>
                <Label htmlFor="child-password">
                  Initial Password * (Min 10 chars, Upper+Lower+Digit)
                </Label>
                <Input
                  id="child-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <div>
                <Label htmlFor="child-confirm-password">Confirm Password *</Label>
                <Input
                  id="child-confirm-password"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    id="child-must-change-pwd"
                    type="checkbox"
                    checked={mustChangePassword}
                    onChange={(e) => setMustChangePassword(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>
                    Require user to change initial password on first login / पहले लॉग-इन पर पासवर्ड बदलना अनिवार्य करें
                  </span>
                </label>
              </div>

              <div className="sm:col-span-2 flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="gold" disabled={submitting}>
                  {submitting ? "Creating..." : "Create User"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Search & Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white/95 p-3 sm:grid-cols-4">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
          <Input
            data-testid="users-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={dict.users.searchPlaceholder}
            className="pl-10"
          />
        </div>

        <div>
          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
          >
            <option value="">All Downline Roles</option>
            {filterableRoles.map((r) => (
              <option key={r} value={r}>
                {dict.roles[r]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="flex min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
          >
            <option value="">All Statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="SUSPENDED">SUSPENDED</option>
            <option value="LOCKED">LOCKED</option>
            <option value="BET_LOCKED">BET_LOCKED</option>
          </select>
        </div>
      </div>

      {loading && <BrandLoader compact label={dict.users.loadingText} />}

      {!loading && error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="flex items-center justify-between gap-4 p-5">
            <p className="text-sm font-medium text-red-800">{error}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadUsers(search, roleFilter, statusFilter, 1)}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {!loading && !error && items.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-base font-bold text-slate-900">{dict.users.emptyTitle}</p>
            <p className="mt-1 text-sm text-slate-600">{dict.users.emptyBody}</p>
          </CardContent>
        </Card>
      )}

      {!loading && !error && items.length > 0 && (
        <>
          {/* Mobile Card View (<768px) */}
          <div className="space-y-3 md:hidden">
            {items.map((item) => (
              <Card key={item.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-bold text-slate-900">{item.fullName}</p>
                      <p className="truncate text-xs text-slate-500">
                        @{item.username} • {dict.roles[item.role]}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Created: {formatTimestampIST(item.createdAt)}
                        {item.creator ? ` by @${item.creator.username}` : ""}
                      </p>
                    </div>
                    {statusBadge(item.status)}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleOpenDetails(item.id)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Details
                    </Button>
                    {item.status !== "ACTIVE" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setStatusConfirmTarget({ user: item, nextStatus: "ACTIVE" })
                        }
                      >
                        Activate
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setStatusConfirmTarget({ user: item, nextStatus: "SUSPENDED" })
                        }
                      >
                        Suspend
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setResetConfirmTarget(item)}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Reset Password
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop / Tablet Table (>=768px) */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Parent / Created</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{item.fullName}</p>
                      <p className="text-xs text-slate-500">@{item.username}</p>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-[#06122E]">
                      {dict.roles[item.role]}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p>{item.parent ? `Parent: @${item.parent.username}` : "—"}</p>
                      <p className="text-[11px] text-slate-500">
                        {formatTimestampIST(item.createdAt)}
                        {item.creator ? ` by @${item.creator.username}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3">{statusBadge(item.status)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleOpenDetails(item.id)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Details
                        </Button>
                        {item.status !== "ACTIVE" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setStatusConfirmTarget({ user: item, nextStatus: "ACTIVE" })
                            }
                          >
                            Activate
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setStatusConfirmTarget({ user: item, nextStatus: "SUSPENDED" })
                            }
                          >
                            Suspend
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setResetConfirmTarget(item)}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Reset
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} users)
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pagination.page <= 1}
                onClick={() =>
                  void loadUsers(search, roleFilter, statusFilter, pagination.page - 1)
                }
              >
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() =>
                  void loadUsers(search, roleFilter, statusFilter, pagination.page + 1)
                }
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      {/* User Details Modal */}
      {(detailLoading || detailUser) && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-lg font-black text-[#06122E]">
                <UserCheck className="h-5 w-5 text-[#0D47A1]" />
                User Details
              </h2>
              <button
                type="button"
                onClick={() => setDetailUser(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {detailLoading ? (
              <BrandLoader compact label="Loading user details..." />
            ) : (
              detailUser && (
                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Username</span>
                      <span className="font-mono font-bold">@{detailUser.username}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Full Name</span>
                      <span className="font-semibold">{detailUser.fullName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Role</span>
                      <span className="font-semibold">{dict.roles[detailUser.role]}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Status</span>
                      {statusBadge(detailUser.status)}
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Parent</span>
                      <span>{detailUser.parent ? `@${detailUser.parent.username}` : "—"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Created By</span>
                      <span>{detailUser.creator ? `@${detailUser.creator.username}` : "—"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Created At</span>
                      <span className="text-xs">{formatTimestampIST(detailUser.createdAt)}</span>
                    </div>
                    {detailUser.credential && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">Password Change Req.</span>
                        <span>{detailUser.credential.mustChangePassword ? "Yes" : "No"}</span>
                      </div>
                    )}
                    {detailUser.account && (
                      <div className="flex justify-between border-t border-slate-200 pt-1.5">
                        <span className="font-bold text-slate-700">Available Coins</span>
                        <CoinAmount
                          value={
                            detailUser.role === "PLAYER"
                              ? detailUser.account.walletBalance
                              : detailUser.account.availableCoins
                          }
                          showUnit
                          className="font-black text-[#0D47A1]"
                        />
                      </div>
                    )}
                    {detailUser.role !== "PLAYER" && (
                      <div className="flex justify-between">
                        <span className="font-bold text-slate-700">Granted P&amp;L Share (Parent-Controlled)</span>
                        <span className="font-black text-[#06122E]">
                          {Number(detailUser.entitlements?.[0]?.plSharePct ?? 0).toFixed(2)}%
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    {detailUser.parent?.username === actorUsername &&
                      detailUser.status === "ACTIVE" && (
                        <>
                          <Link
                            href={`/coins?target=${detailUser.id}`}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] px-3.5 text-xs font-extrabold text-[#06122E] hover:brightness-95"
                          >
                            <Coins className="h-3.5 w-3.5" />
                            {isHi ? "Transfer Coins / कॉइन भेजें" : "Transfer Coins"}
                          </Link>
                          {detailUser.role !== "PLAYER" && (
                            <Link
                              href="/pl-shares"
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-[#06122E] hover:bg-slate-50"
                            >
                              {isHi ? "P&L Share सेट करें" : "Configure P&L Share"}
                            </Link>
                          )}
                        </>
                      )}
                    <Button type="button" variant="outline" onClick={() => setDetailUser(null)}>
                      Close
                    </Button>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Status Update Confirmation Dialog */}
      {statusConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
              <h2 className="text-lg font-black text-[#06122E]">Confirm Status Update</h2>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Change status of <strong>@{statusConfirmTarget.user.username}</strong> from{" "}
              <strong>{statusConfirmTarget.user.status}</strong> to{" "}
              <strong>{statusConfirmTarget.nextStatus}</strong>?{" "}
              {statusConfirmTarget.nextStatus !== "ACTIVE" &&
                "Active sessions for this account will be revoked immediately."}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setStatusConfirmTarget(null)}
                disabled={statusSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={statusConfirmTarget.nextStatus === "ACTIVE" ? "gold" : "destructive"}
                data-testid="confirm-status-update-btn"
                onClick={() => void handleConfirmedStatusUpdate()}
                disabled={statusSubmitting}
              >
                {statusSubmitting ? "Saving..." : "Confirm"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Password Reset Confirmation Dialog */}
      {resetConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-[#0D47A1]">
              <KeyRound className="h-5 w-5" />
              <h2 className="text-lg font-black text-[#06122E]">Initiate Password Reset</h2>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Generate a single-use 15-minute password reset link for{" "}
              <strong>@{resetConfirmTarget.username}</strong>? Any prior unused reset tokens will be
              invalidated and logged in AuditLog.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetConfirmTarget(null)}
                disabled={resetSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="gold"
                data-testid="confirm-pwd-reset-btn"
                onClick={() => void handleInitiatePasswordReset()}
                disabled={resetSubmitting}
              >
                {resetSubmitting ? "Generating..." : "Generate Reset Link"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
