"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { UserRole, UserStatus } from "@prisma/client";
import { Plus, Search, UserPlus } from "lucide-react";
import { dictionaries, type AppLocale } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label, Skeleton } from "@/components/ui/primitives";

interface DownlineItem {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  parentId: string | null;
  createdAt: string;
  parent?: { id: string; username: string; role: UserRole } | null;
}

export function UsersManagementView({
  locale,
  allowedChildRole,
}: {
  locale: AppLocale;
  allowedChildRole: UserRole | null;
}) {
  const dict = dictionaries[locale];
  const [items, setItems] = useState<DownlineItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadUsers = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("search", q.trim());
      const res = await fetch(`/api/v1/users?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.messageHiEn ?? data?.error?.message ?? "Failed to load users");
        return;
      }
      setItems(data.items ?? []);
    } catch {
      setError("Network error while loading users.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadUsers(search);
    }, 200);
    return () => clearTimeout(timer);
  }, [search, loadUsers]);

  async function handleCreateChild(e: React.FormEvent) {
    e.preventDefault();
    if (!allowedChildRole) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await fetch("/api/v1/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          fullName,
          email: email.trim() ? email.trim() : null,
          password,
          role: allowedChildRole,
          preferredLocale: locale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data?.error?.messageHiEn ?? data?.error?.message ?? "Failed to create user");
        return;
      }
      setUsername("");
      setFullName("");
      setEmail("");
      setPassword("");
      setShowCreate(false);
      await loadUsers(search);
    } catch {
      setFormError("Network error.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusToggle(userId: string, nextStatus: UserStatus) {
    const res = await fetch(`/api/v1/users/${userId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      await loadUsers(search);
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold sm:text-2xl">{dict.users.title}</h1>
          <p className="text-sm text-slate-600">{dict.users.subtitle}</p>
        </div>
        {allowedChildRole && (
          <Button onClick={() => setShowCreate((v) => !v)}>
            <Plus className="h-4 w-4" />
            {dict.users.createChildBtn} ({allowedChildRole})
          </Button>
        )}
      </div>

      {showCreate && allowedChildRole && (
        <Card className="border-indigo-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-indigo-700" />
              New {dict.roles[allowedChildRole]}
            </CardTitle>
            <CardDescription>
              Created directly under your account with zero financial coin defaults.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {formError && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                {formError}
              </div>
            )}
            <form onSubmit={handleCreateChild} className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="child-username">Username</Label>
                <Input
                  id="child-username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. master_south"
                />
              </div>
              <div>
                <Label htmlFor="child-fullname">Full Name / पूरा नाम</Label>
                <Input
                  id="child-fullname"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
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
              <div>
                <Label htmlFor="child-password">Password (Min 10 chars, Upper+Lower+Digit)</Label>
                <Input
                  id="child-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-2 justify-end">
                <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "..." : "Create User"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={dict.users.searchPlaceholder}
          className="pl-10"
        />
      </div>

      {loading && (
        <div className="space-y-3" aria-label={dict.users.loadingText}>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {!loading && error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-5 flex items-center justify-between gap-4">
            <p className="text-sm font-medium text-red-800">{error}</p>
            <Button variant="outline" size="sm" onClick={() => void loadUsers(search)}>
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
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">{item.fullName}</p>
                      <p className="text-xs text-slate-500">
                        @{item.username} • {dict.roles[item.role]}
                      </p>
                    </div>
                    {statusBadge(item.status)}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.status !== "ACTIVE" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleStatusToggle(item.id, "ACTIVE")}
                      >
                        Activate
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleStatusToggle(item.id, "SUSPENDED")}
                      >
                        Suspend
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop / Tablet Table (>=768px) */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Parent</th>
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
                    <td className="px-4 py-3">{dict.roles[item.role]}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {item.parent ? `@${item.parent.username}` : "—"}
                    </td>
                    <td className="px-4 py-3">{statusBadge(item.status)}</td>
                    <td className="px-4 py-3 text-right">
                      {item.status !== "ACTIVE" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleStatusToggle(item.id, "ACTIVE")}
                        >
                          Activate
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleStatusToggle(item.id, "SUSPENDED")}
                        >
                          Suspend
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
