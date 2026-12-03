import Redis from "ioredis";

const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

export function getRedisClient(): Redis {
  if (!globalForRedis.redis) {
    const url = process.env.REDIS_URL || "redis://localhost:6379";
    globalForRedis.redis = new Redis(url, {
      lazyConnect: true,
      connectTimeout: 1000,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      retryStrategy: () => null,
    });
    globalForRedis.redis.on("error", () => {
      // Handled gracefully by healthcheck & rate-limiter error boundaries
    });
  }
  return globalForRedis.redis;
}

export async function pingRedis(): Promise<boolean> {
  try {
    const client = getRedisClient();
    if (client.status === "wait") {
      await client.connect();
    }
    const pong = await client.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}
