import * as OTPAuth from "otpauth";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { decryptAesGcm, encryptAesGcm, generateOpaqueToken, sha256Hex } from "@/server/auth/crypto-utils";

const MFA_ISSUER = "OD Fun";
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_MFA_ATTEMPTS = 5;

function createTotpInstance(accountLabel: string, secretBase32: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: MFA_ISSUER,
    label: accountLabel,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

export function verifyTotpCode(accountLabel: string, secretBase32: string, code: string): boolean {
  const cleaned = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return false;
  const totp = createTotpInstance(accountLabel, secretBase32);
  const delta = totp.validate({ token: cleaned, window: 1 });
  return delta !== null;
}

export async function setupTotpMfa(
  userId: string,
  accountLabel: string
): Promise<{ factorId: string; manualSecret: string; otpauthUri: string; qrDataUrl: string }> {
  const secret = new OTPAuth.Secret({ size: 20 });
  const secretBase32 = secret.base32;
  const totp = createTotpInstance(accountLabel, secretBase32);
  const otpauthUri = totp.toString();
  const qrDataUrl = await QRCode.toDataURL(otpauthUri);
  const encryptedSecret = encryptAesGcm(secretBase32);

  // Remove any stale unverified setups so user gets a clean setup
  await prisma.mfaFactor.deleteMany({
    where: { userId, isVerified: false },
  });

  const factor = await prisma.mfaFactor.create({
    data: {
      userId,
      type: "TOTP",
      encryptedSecret,
      isVerified: false,
    },
  });

  return {
    factorId: factor.id,
    manualSecret: secretBase32,
    otpauthUri,
    qrDataUrl,
  };
}

export async function enableTotpMfa(
  userId: string,
  accountLabel: string,
  code: string
): Promise<{ enabled: boolean; backupCodes?: string[]; error?: string }> {
  const pendingFactor = await prisma.mfaFactor.findFirst({
    where: { userId, type: "TOTP", isVerified: false },
    orderBy: { createdAt: "desc" },
  });

  if (!pendingFactor) {
    return { enabled: false, error: "No pending MFA setup found. Start setup first." };
  }

  const secretBase32 = decryptAesGcm(pendingFactor.encryptedSecret);
  if (!verifyTotpCode(accountLabel, secretBase32, code)) {
    return { enabled: false, error: "Invalid 6-digit authenticator code." };
  }

  const plaintextCodes = Array.from({ length: 8 }, () =>
    generateOpaqueToken(5).toUpperCase().replace(/[^A-Z0-9]/g, "A").slice(0, 8)
  );
  const hashedCodes = plaintextCodes.map((c) => sha256Hex(c));

  await prisma.$transaction([
    prisma.mfaFactor.deleteMany({
      where: { userId, isVerified: true, id: { not: pendingFactor.id } },
    }),
    prisma.mfaFactor.update({
      where: { id: pendingFactor.id },
      data: {
        isVerified: true,
        backupCodesHash: hashedCodes,
      },
    }),
  ]);

  return { enabled: true, backupCodes: plaintextCodes };
}

export async function disableTotpMfa(userId: string): Promise<void> {
  await prisma.mfaFactor.deleteMany({
    where: { userId, type: "TOTP" },
  });
}

export async function hasVerifiedMfa(userId: string): Promise<boolean> {
  const count = await prisma.mfaFactor.count({
    where: { userId, type: "TOTP", isVerified: true },
  });
  return count > 0;
}

export async function createMfaChallenge(userId: string): Promise<{ rawChallengeToken: string; expiresAt: Date }> {
  const rawChallengeToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawChallengeToken);
  const expiresAt = new Date(Date.now() + MFA_CHALLENGE_TTL_MS);

  await prisma.mfaChallenge.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
    },
  });

  return { rawChallengeToken, expiresAt };
}

export async function verifyMfaChallengeCode(
  rawChallengeToken: string,
  submittedCode: string
): Promise<{ valid: boolean; userId?: string; reason?: string; usedBackupCode?: boolean }> {
  const tokenHash = sha256Hex(rawChallengeToken);
  const challenge = await prisma.mfaChallenge.findUnique({
    where: { tokenHash },
    include: {
      user: { select: { id: true, username: true, status: true } },
    },
  });

  if (!challenge || challenge.consumedAt !== null || challenge.expiresAt <= new Date()) {
    return { valid: false, reason: "MFA challenge expired or invalid." };
  }

  if (challenge.attempts >= MAX_MFA_ATTEMPTS) {
    return { valid: false, reason: "Maximum MFA attempts exceeded. Please login again." };
  }

  if (challenge.user.status === "SUSPENDED" || challenge.user.status === "LOCKED") {
    return { valid: false, reason: "Account is not active." };
  }

  const factor = await prisma.mfaFactor.findFirst({
    where: { userId: challenge.userId, type: "TOTP", isVerified: true },
  });

  if (!factor) {
    return { valid: false, reason: "MFA factor not configured." };
  }

  const secretBase32 = decryptAesGcm(factor.encryptedSecret);
  const isTotpValid = verifyTotpCode(challenge.user.username, secretBase32, submittedCode);

  if (isTotpValid) {
    await prisma.mfaChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });
    return { valid: true, userId: challenge.userId, usedBackupCode: false };
  }

  // Check single-use backup codes
  const normalizedBackup = submittedCode.trim().toUpperCase();
  const submittedHash = sha256Hex(normalizedBackup);
  const storedHashes = Array.isArray(factor.backupCodesHash) ? (factor.backupCodesHash as string[]) : [];
  const matchIdx = storedHashes.findIndex((h) => h === submittedHash);

  if (matchIdx !== -1) {
    const remainingHashes = storedHashes.filter((_, idx) => idx !== matchIdx);
    await prisma.$transaction([
      prisma.mfaFactor.update({
        where: { id: factor.id },
        data: { backupCodesHash: remainingHashes },
      }),
      prisma.mfaChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      }),
    ]);
    return { valid: true, userId: challenge.userId, usedBackupCode: true };
  }

  await prisma.mfaChallenge.update({
    where: { id: challenge.id },
    data: { attempts: { increment: 1 } },
  });

  return { valid: false, reason: "Invalid verification code." };
}
