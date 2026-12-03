"use client";

import React, { useEffect, useState } from "react";
import type { UserRole, UserStatus } from "@prisma/client";
import { GitFork } from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";

interface TreeNode {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  parentId: string | null;
  depth?: number;
}

export function HierarchyTreeView() {
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/v1/hierarchy/tree");
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error?.message ?? "Failed to load hierarchy tree");
          return;
        }
        setNodes(data.nodes ?? []);
      } catch {
        setError("Network error");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold sm:text-2xl flex items-center gap-2">
          <GitFork className="h-5 w-5 text-indigo-700" />
          Network Tree / नेटवर्क ट्री
        </h1>
        <p className="text-sm text-slate-600">
          Only users within your authorized branch appear below.
        </p>
      </div>

      {loading && <BrandLoader compact label="Loading Network Tree..." />}
      {!loading && error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-4 text-sm text-red-800">{error}</CardContent>
        </Card>
      )}
      {!loading && !error && (
        <Card>
          <CardHeader>
            <CardTitle>Scoped Nodes ({nodes.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {nodes.map((node) => (
              <div
                key={node.id}
                style={{ marginLeft: `${Math.min(node.depth ?? 0, 5) * 16}px` }}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">{node.fullName}</p>
                  <p className="text-xs text-slate-500">@{node.username}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge>{node.role}</Badge>
                  <Badge variant={node.status === "ACTIVE" ? "success" : "warning"}>
                    {node.status}
                  </Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
