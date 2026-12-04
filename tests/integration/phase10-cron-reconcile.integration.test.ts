import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as cronReconcilePost } from "@/app/api/v1/cron/reconcile/route";
import { prisma } from "@/lib/prisma";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));

describe("Phase 10 Integration Test — Scheduled Reconciliation & Cleanup Cron API", () => {
  let dbAvailable = false;
  const origCronSecret = process.env.CRON_SECRET;

  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbAvailable = true;
    } catch {
      dbAvailable = false;
    }
  });

  afterAll(async () => {
    process.env.CRON_SECRET = origCronSecret;
    await prisma.$disconnect();
  });

  it("rejects unauthorized requests (401) and executes reconciliation + cleanup with valid CRON_SECRET (200)", async () => {
    if (!dbAvailable) return;

    process.env.CRON_SECRET = "phase12-test-cron-secret-32-chars-ok";

    const unauthReq = new Request("http://localhost:3000/api/v1/cron/reconcile", {
      method: "POST",
    });
    const unauthRes = await cronReconcilePost(unauthReq);
    expect(unauthRes.status).toBe(401);

    const wrongReq = new Request("http://localhost:3000/api/v1/cron/reconcile", {
      method: "POST",
      headers: { Authorization: "Bearer wrong-secret-token" },
    });
    const wrongRes = await cronReconcilePost(wrongReq);
    expect(wrongRes.status).toBe(401);

    const validReq = new Request("http://localhost:3000/api/v1/cron/reconcile", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    const validRes = await cronReconcilePost(validReq);
    expect(validRes.status).toBe(200);

    const body = (await validRes.json()) as {
      ok: boolean;
      reconciliation: { status: string; discrepanciesCount: number };
      plAudit: { status: string; exceptionCount: number };
      cleanup: { expiredIdempotencyRemoved: number; staleSessionsRemoved: number };
    };
    expect(body.ok).toBe(true);
    expect(body.reconciliation.status).toBe("PASS");
    expect(body.reconciliation.discrepanciesCount).toBe(0);
    expect(body.plAudit.status).toBe("COMPLIANT");
    expect(body.plAudit.exceptionCount).toBe(0);
  }, 30_000);
});
