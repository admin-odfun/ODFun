import crypto from "node:crypto";
import { z } from "zod";

const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LEN = 32;

export const passwordPolicySchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password must be at most 128 characters")
  .refine((v) => /[a-z]/.test(v), "Password must contain a lowercase letter")
  .refine((v) => /[A-Z]/.test(v), "Password must contain an uppercase letter")
  .refine((v) => /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(v), "Password must contain a number or symbol");

export function hashPasswordArgon2id(password: string): string {
  const nonce = crypto.randomBytes(16);
  const derived = crypto.argon2Sync("argon2id", {
    message: password,
    nonce,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LEN,
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
  });
  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${nonce.toString("base64")}$${derived.toString("base64")}`;
}

export function verifyPasswordArgon2id(password: string, encodedHash: string): boolean {
  const parts = encodedHash.split("$");
  if (parts.length !== 6 || parts[1] !== "argon2id") {
    return false;
  }
  const paramsPart = parts[3];
  const saltB64 = parts[4];
  const hashB64 = parts[5];

  const paramMap = new Map<string, number>();
  for (const kv of paramsPart.split(",")) {
    const [k, val] = kv.split("=");
    if (k && val) paramMap.set(k, Number(val));
  }

  const memory = paramMap.get("m") ?? ARGON2_MEMORY_KIB;
  const passes = paramMap.get("t") ?? ARGON2_PASSES;
  const parallelism = paramMap.get("p") ?? ARGON2_PARALLELISM;

  const nonce = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(hashB64, "base64");

  const actual = crypto.argon2Sync("argon2id", {
    message: password,
    nonce,
    parallelism,
    tagLength: expected.length,
    memory,
    passes,
  });

  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}
