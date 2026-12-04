import { timingSafeEqual } from "node:crypto";

export function verifyCronBearerToken(
  authHeader: string | null,
  expectedSecret: string | undefined
): boolean {
  if (!expectedSecret || expectedSecret.length < 16 || !authHeader) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return false;

  const providedBuf = Buffer.from(match[1], "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  if (providedBuf.length !== expectedBuf.length) return false;

  return timingSafeEqual(providedBuf, expectedBuf);
}
