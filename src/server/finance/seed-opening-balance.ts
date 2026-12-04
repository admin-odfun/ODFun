import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { recordAuditLog } from "@/server/audit/audit.service";
import { lockAccountsForUsers, postBalancedLedgerTransaction } from "./ledger.service";
import { formatMoney, toMoneyDecimal } from "./money";

export const DEV_SEED_OPENING_IDEMPOTENCY_KEY = "seed-opening-treasury-masteradmin-v1";
export const DEV_SEED_OPENING_AMOUNT = "1000000.0000";

/**
 * Idempotently posts the development/test Master Admin opening balance via balanced
 * double-entry ledger entries (SYSTEM_TREASURY DEBIT -> masteradmin CREDIT).
 * Safe against repeated seed runs.
 */
export async function ensureDevSeedOpeningBalance(
  tx: Prisma.TransactionClient,
  masterAdminUserId: string
): Promise<{ created: boolean; amount: string }> {
  const existing = await tx.financialTransaction.findUnique({
    where: { idempotencyKey: DEV_SEED_OPENING_IDEMPOTENCY_KEY },
    select: { id: true, totalCredit: true },
  });

  if (existing) {
    return {
      created: false,
      amount: formatMoney(existing.totalCredit, 4),
    };
  }

  const locked = await lockAccountsForUsers(tx, [masterAdminUserId]);
  const masterAcc = locked.get(masterAdminUserId)!;
  const currentCoins = toMoneyDecimal(masterAcc.availableCoins);
  const openingAmount = new Decimal(DEV_SEED_OPENING_AMOUNT);
  const nextCoins = currentCoins.plus(openingAmount);

  await tx.account.update({
    where: { userId: masterAdminUserId },
    data: {
      availableCoins: nextCoins.toFixed(4),
      version: { increment: 1 },
    },
  });

  const referenceId = randomUUID();
  const { transaction } = await postBalancedLedgerTransaction(tx, {
    transactionRef: "TXN-OPEN-DEVSEED-0001",
    category: "OPENING_BALANCE",
    referenceType: "SYSTEM_SEED_OPENING",
    referenceId,
    description: "Development & test Master Admin opening coin supply (1,000,000 Coins)",
    idempotencyKey: DEV_SEED_OPENING_IDEMPOTENCY_KEY,
    createdBy: masterAdminUserId,
    lines: [
      {
        accountScope: "SYSTEM_TREASURY",
        accountUserId: null,
        counterpartyUserId: masterAdminUserId,
        direction: "DEBIT",
        bucket: "COINS",
        amount: openingAmount,
        bucketBalanceAfter: nextCoins.negated(), // Treasury cumulative net issuance tracking or zero
      },
      {
        accountScope: "USER",
        accountUserId: masterAdminUserId,
        counterpartyUserId: null,
        direction: "CREDIT",
        bucket: "COINS",
        amount: openingAmount,
        bucketBalanceAfter: nextCoins,
      },
    ],
  });

  await recordAuditLog(tx, {
    actorUserId: masterAdminUserId,
    actorRole: "MASTER_ADMIN",
    action: "DEV_SEED_OPENING_BALANCE_POSTED",
    targetType: "FINANCIAL_TRANSACTION",
    targetId: transaction.id,
    beforeState: { availableCoins: formatMoney(currentCoins, 4) },
    afterState: {
      availableCoins: formatMoney(nextCoins, 4),
      transactionRef: transaction.transactionRef,
      amount: formatMoney(openingAmount, 4),
    },
  });

  return {
    created: true,
    amount: formatMoney(openingAmount, 4),
  };
}
