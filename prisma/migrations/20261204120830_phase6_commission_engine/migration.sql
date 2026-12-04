-- CreateEnum
CREATE TYPE "CommissionSettlementStatus" AS ENUM ('POSTED', 'ZERO_NOOP', 'REVERSED');

-- DropForeignKey
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_account_user_id_fkey";

-- DropForeignKey
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_financial_transaction_id_fkey";

-- DropForeignKey
ALTER TABLE "pl_settlements" DROP CONSTRAINT "pl_settlements_financial_transaction_id_fkey";

-- AlterTable
ALTER TABLE "commission_distributions" ADD COLUMN     "commission_settlement_id" UUID;

-- CreateTable
CREATE TABLE "bet_commission_snapshots" (
    "id" UUID NOT NULL,
    "bet_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "commission_type" "CommissionType" NOT NULL,
    "root_ceiling_pct" DECIMAL(7,4) NOT NULL DEFAULT 100,
    "chain" JSONB NOT NULL,
    "policy_version_ids" JSONB NOT NULL,
    "snapshot_hash" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bet_commission_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_settlements" (
    "id" UUID NOT NULL,
    "settlement_ref" VARCHAR(64) NOT NULL,
    "bet_id" UUID NOT NULL,
    "commission_type" "CommissionType" NOT NULL,
    "market_settlement_id" UUID NOT NULL,
    "financial_transaction_id" UUID,
    "basis_amount" DECIMAL(18,4) NOT NULL,
    "total_commission" DECIMAL(18,4) NOT NULL,
    "status" "CommissionSettlementStatus" NOT NULL DEFAULT 'POSTED',
    "settled_by" UUID NOT NULL,
    "settled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bet_commission_snapshots_bet_id_key" ON "bet_commission_snapshots"("bet_id");

-- CreateIndex
CREATE INDEX "bet_commission_snapshots_player_id_commission_type_created__idx" ON "bet_commission_snapshots"("player_id", "commission_type", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "commission_settlements_settlement_ref_key" ON "commission_settlements"("settlement_ref");

-- CreateIndex
CREATE UNIQUE INDEX "commission_settlements_financial_transaction_id_key" ON "commission_settlements"("financial_transaction_id");

-- CreateIndex
CREATE INDEX "commission_settlements_market_settlement_id_idx" ON "commission_settlements"("market_settlement_id");

-- CreateIndex
CREATE INDEX "commission_settlements_commission_type_settled_at_idx" ON "commission_settlements"("commission_type", "settled_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "commission_settlements_bet_id_commission_type_key" ON "commission_settlements"("bet_id", "commission_type");

-- CreateIndex
CREATE INDEX "commission_distributions_commission_settlement_id_idx" ON "commission_distributions"("commission_settlement_id");

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_financial_transaction_id_fkey" FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_user_id_fkey" FOREIGN KEY ("account_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pl_settlements" ADD CONSTRAINT "pl_settlements_financial_transaction_id_fkey" FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_distributions" ADD CONSTRAINT "commission_distributions_commission_settlement_id_fkey" FOREIGN KEY ("commission_settlement_id") REFERENCES "commission_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bet_commission_snapshots" ADD CONSTRAINT "bet_commission_snapshots_bet_id_fkey" FOREIGN KEY ("bet_id") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bet_commission_snapshots" ADD CONSTRAINT "bet_commission_snapshots_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_settlements" ADD CONSTRAINT "commission_settlements_bet_id_fkey" FOREIGN KEY ("bet_id") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_settlements" ADD CONSTRAINT "commission_settlements_market_settlement_id_fkey" FOREIGN KEY ("market_settlement_id") REFERENCES "market_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_settlements" ADD CONSTRAINT "commission_settlements_financial_transaction_id_fkey" FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_settlements" ADD CONSTRAINT "commission_settlements_settled_by_fkey" FOREIGN KEY ("settled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
