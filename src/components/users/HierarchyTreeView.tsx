"use client";

import React, { useEffect, useState } from "react";
import type { UserRole, UserStatus } from "@prisma/client";
import { GitFork } from "lucide-react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { dictionaries } from "@/lib/i18n/dictionaries";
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

const STATUS_LABELS: Record<UserStatus, string> = {
  ACTIVE: "सक्रिय",
  SUSPENDED: "निलंबित",
  LOCKED: "लॉक्ड",
  BET_LOCKED: "बेट लॉक्ड",
};

export function HierarchyTreeView() {
  const dict = dictionaries["hi-en"];
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/v1/hierarchy/tree");
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error?.messageHiEn ?? data?.error?.message ?? "नेटवर्क ट्री लोड नहीं हो सका।");
          return;
        }
        setNodes(data.nodes ?? []);
      } catch {
        setError("नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold sm:text-2xl flex items-center gap-2 text-[#06122E]">
          <GitFork className="h-5 w-5 text-[#0D47A1]" />
          नेटवर्क ट्री
        </h1>
        <p className="text-sm text-slate-600">
          यहाँ केवल आपकी अधिकृत ब्रांच के पदानुक्रम खाते दिखाई देते हैं।
        </p>
      </div>

      {loading && <BrandLoader compact label="नेटवर्क ट्री लोड हो रहा है..." />}
      {!loading && error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-4 text-sm text-red-800">{error}</CardContent>
        </Card>
      )}
      {!loading && !error && (
        <Card>
          <CardHeader>
            <CardTitle>अधिकृत ब्रांच नोड्स ({nodes.length})</CardTitle>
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
                  <Badge>{dict.roles[node.role]}</Badge>
                  <Badge variant={node.status === "ACTIVE" ? "success" : "warning"}>
                    {STATUS_LABELS[node.status] ?? node.status}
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
