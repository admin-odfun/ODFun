import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { pingRedis } from "@/lib/redis";

export async function GET(): Promise<NextResponse> {
  let dbOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const redisOk = await pingRedis();
  const healthy = dbOk && redisOk;

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      checks: {
        postgres: dbOk ? "up" : "down",
        redis: redisOk ? "up" : "down",
      },
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 }
  );
}
