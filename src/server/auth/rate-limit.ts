import { getRedisClient } from "@/lib/redis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const memoryFallback = new Map<string, { count: number; expiresAt: number }>();

export async function consumeRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const fullKey = `odfun:rl:${key}`;

  try {
    const redis = getRedisClient();
    if (redis.status === "wait") {
      await redis.connect();
    }
    const count = await redis.incr(fullKey);
    if (count === 1) {
      await redis.expire(fullKey, windowSeconds);
    }
    const ttl = await redis.ttl(fullKey);
    const retryAfterSeconds = ttl > 0 ? ttl : windowSeconds;
    const allowed = count <= maxRequests;
    return {
      allowed,
      remaining: Math.max(0, maxRequests - count),
      retryAfterSeconds: allowed ? 0 : retryAfterSeconds,
    };
  } catch {
    // Fallback only if Redis is temporarily unreachable in isolated tests
    const now = Date.now();
    const current = memoryFallback.get(fullKey);
    if (!current || current.expiresAt <= now) {
      memoryFallback.set(fullKey, {
        count: 1,
        expiresAt: now + windowSeconds * 1000,
      });
      return { allowed: true, remaining: Math.max(0, maxRequests - 1), retryAfterSeconds: 0 };
    }
    current.count += 1;
    const allowed = current.count <= maxRequests;
    const retryAfterSeconds = Math.max(1, Math.ceil((current.expiresAt - now) / 1000));
    return {
      allowed,
      remaining: Math.max(0, maxRequests - current.count),
      retryAfterSeconds: allowed ? 0 : retryAfterSeconds,
    };
  }
}

export async function resetRateLimitForTests(keyPrefix = "odfun:rl:"): Promise<void> {
  for (const key of memoryFallback.keys()) {
    if (key.startsWith(keyPrefix)) {
      memoryFallback.delete(key);
    }
  }
  try {
    const redis = getRedisClient();
    if (redis.status === "wait") {
      await redis.connect();
    }
    const keys = await redis.keys(`${keyPrefix}*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } catch {
    // ignore if Redis unavailable
  }
}
