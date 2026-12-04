-- Phase 4.4: CLIENT -> PLAYER Non-Destructive Role Rename + P&L Settlement Snapshot & Ledger Tables

-- 1. Safely migrate UserRole enum CLIENT -> PLAYER in-place preserving all users, balances, ledger & audit history
CREATE TYPE "UserRole_new" AS ENUM ('MASTER_ADMIN', 'MASTER', 'SUPER_AGENT', 'AGENT', 'PLAYER');

ALTER TABLE "users"
  ALTER COLUMN "role" TYPE "UserRole_new"
  USING ((CASE WHEN "role"::text = 'CLIENT' THEN 'PLAYER' ELSE "role"::text END)::"UserRole_new");

ALTER TABLE "pl_share_distributions"
  ALTER COLUMN "role" TYPE "UserRole_new"
  USING ((CASE WHEN "role"::text = 'CLIENT' THEN 'PLAYER' ELSE "role"::text END)::"UserRole_new");

ALTER TABLE "commission_distributions"
  ALTER COLUMN "role" TYPE "UserRole_new"
  USING ((CASE WHEN "role"::text = 'CLIENT' THEN 'PLAYER' ELSE "role"::text END)::"UserRole_new");

ALTER TYPE "UserRole" RENAME TO "UserRole_old";
ALTER TYPE "UserRole_new" RENAME TO "UserRole";
DROP TYPE "UserRole_old";

-- 2. Extend bets with unique bet_ref & idempotency_key (safe defaults if table has rows, none exist currently)
ALTER TABLE "bets"
  ADD COLUMN IF NOT EXISTS "bet_ref" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "idempotency_key" VARCHAR(128);

UPDATE "bets"
SET "bet_ref" = 'BET-LEGACY-' || SUBSTRING("id"::text FROM 1 FOR 8),
    "idempotency_key" = 'legacy-' || "id"::text
WHERE "bet_ref" IS NULL OR "idempotency_key" IS NULL;

ALTER TABLE "bets"
  ALTER COLUMN "bet_ref" SET NOT NULL,
  ALTER COLUMN "idempotency_key" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "bets_bet_ref_key" ON "bets"("bet_ref");
CREATE UNIQUE INDEX IF NOT EXISTS "bets_idempotency_key_key" ON "bets"("idempotency_key");

-- 3. Immutable Bet Placement P&L Snapshot table (OPTION A enforcement)
CREATE TABLE IF NOT EXISTS "bet_pl_snapshots" (
  "id" UUID NOT NULL,
  "bet_id" UUID NOT NULL,
  "player_id" UUID NOT NULL,
  "root_ceiling_pct" DECIMAL(7,4) NOT NULL DEFAULT 100.0000,
  "chain" JSONB NOT NULL,
  "policy_version_ids" JSONB NOT NULL,
  "snapshot_hash" VARCHAR(128) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "bet_pl_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bet_pl_snapshots_bet_id_fkey"
    FOREIGN KEY ("bet_id") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bet_pl_snapshots_player_id_fkey"
    FOREIGN KEY ("player_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "bet_pl_snapshots_bet_id_key" ON "bet_pl_snapshots"("bet_id");
CREATE INDEX IF NOT EXISTS "bet_pl_snapshots_player_id_created_at_idx" ON "bet_pl_snapshots"("player_id", "created_at" DESC);

-- Reuse append-only trigger from 0001_init so snapshots can NEVER be modified or deleted
CREATE TRIGGER "trg_bet_pl_snapshots_immutable"
  BEFORE UPDATE OR DELETE ON "bet_pl_snapshots"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

-- Also guard bets.entitlement_snapshot once written at bet placement
CREATE OR REPLACE FUNCTION protect_bet_entitlement_snapshot_update()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."entitlement_snapshot" IS NOT NULL
     AND NEW."entitlement_snapshot" IS DISTINCT FROM OLD."entitlement_snapshot" THEN
    RAISE EXCEPTION 'Table bets prohibits modifying historical entitlement_snapshot after placement.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_bets_snapshot_immutable"
  BEFORE UPDATE ON "bets"
  FOR EACH ROW EXECUTE FUNCTION protect_bet_entitlement_snapshot_update();

-- 4. P&L Settlement batch table linking each settled bet 1:1 with its balanced PL_SHARE ledger tx
CREATE TYPE "PLSettlementStatus" AS ENUM ('POSTED', 'ZERO_NOOP', 'REVERSED');

CREATE TABLE IF NOT EXISTS "pl_settlements" (
  "id" UUID NOT NULL,
  "settlement_ref" VARCHAR(64) NOT NULL,
  "bet_id" UUID NOT NULL,
  "market_settlement_id" UUID NOT NULL,
  "financial_transaction_id" UUID,
  "player_net_pl" DECIMAL(18,4) NOT NULL,
  "upline_pool_amount" DECIMAL(18,4) NOT NULL,
  "total_distributed" DECIMAL(18,4) NOT NULL,
  "status" "PLSettlementStatus" NOT NULL DEFAULT 'POSTED',
  "settled_by" UUID NOT NULL,
  "settled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "pl_settlements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pl_settlements_bet_id_fkey"
    FOREIGN KEY ("bet_id") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pl_settlements_market_settlement_id_fkey"
    FOREIGN KEY ("market_settlement_id") REFERENCES "market_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pl_settlements_financial_transaction_id_fkey"
    FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pl_settlements_settled_by_fkey"
    FOREIGN KEY ("settled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_pl_settlement_pool_conservation"
    CHECK ("upline_pool_amount" = -"player_net_pl" AND "total_distributed" = "upline_pool_amount")
);

CREATE UNIQUE INDEX IF NOT EXISTS "pl_settlements_settlement_ref_key" ON "pl_settlements"("settlement_ref");
CREATE UNIQUE INDEX IF NOT EXISTS "pl_settlements_bet_id_key" ON "pl_settlements"("bet_id");
CREATE UNIQUE INDEX IF NOT EXISTS "pl_settlements_financial_transaction_id_key" ON "pl_settlements"("financial_transaction_id");
CREATE INDEX IF NOT EXISTS "pl_settlements_market_settlement_id_idx" ON "pl_settlements"("market_settlement_id");
CREATE INDEX IF NOT EXISTS "pl_settlements_settled_at_idx" ON "pl_settlements"("settled_at" DESC);

-- Protect pl_settlements against deletion and unauthorized mutation (allow only POSTED -> REVERSED)
CREATE OR REPLACE FUNCTION protect_pl_settlement_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Table % prohibits DELETE operations.', TG_TABLE_NAME;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" = 'POSTED'
       AND NEW."status" = 'REVERSED'
       AND NEW."id" = OLD."id"
       AND NEW."settlement_ref" = OLD."settlement_ref"
       AND NEW."bet_id" = OLD."bet_id"
       AND NEW."market_settlement_id" = OLD."market_settlement_id"
       AND NEW."financial_transaction_id" IS NOT DISTINCT FROM OLD."financial_transaction_id"
       AND NEW."player_net_pl" = OLD."player_net_pl"
       AND NEW."upline_pool_amount" = OLD."upline_pool_amount"
       AND NEW."total_distributed" = OLD."total_distributed"
       AND NEW."settled_by" = OLD."settled_by"
       AND NEW."settled_at" = OLD."settled_at" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Table % is immutable except for POSTED -> REVERSED status transition.', TG_TABLE_NAME;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_pl_settlements_immutable"
  BEFORE UPDATE OR DELETE ON "pl_settlements"
  FOR EACH ROW EXECUTE FUNCTION protect_pl_settlement_immutability();

-- Link pl_share_distributions -> pl_settlements and protect distributions append-only
ALTER TABLE "pl_share_distributions"
  ADD COLUMN IF NOT EXISTS "pl_settlement_id" UUID;

ALTER TABLE "pl_share_distributions"
  ADD CONSTRAINT "pl_share_distributions_pl_settlement_id_fkey"
  FOREIGN KEY ("pl_settlement_id") REFERENCES "pl_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "pl_share_distributions_pl_settlement_id_idx"
  ON "pl_share_distributions"("pl_settlement_id");

CREATE TRIGGER "trg_pl_share_distributions_immutable"
  BEFORE UPDATE OR DELETE ON "pl_share_distributions"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

-- 5. Audit event recording CLIENT -> PLAYER non-destructive migration
INSERT INTO "audit_logs" (
  "id",
  "actor_user_id",
  "actor_role",
  "action",
  "target_type",
  "target_id",
  "after_state",
  "created_at"
)
SELECT
  gen_random_uuid(),
  (SELECT "id" FROM "users" WHERE "role" = 'MASTER_ADMIN' LIMIT 1),
  'MASTER_ADMIN',
  'ROLE_CLIENT_RENAMED_TO_PLAYER',
  'SYSTEM_MIGRATION',
  'PHASE_4_4_CLIENT_TO_PLAYER',
  jsonb_build_object(
    'migratedPlayerCount', (SELECT COUNT(*) FROM "users" WHERE "role" = 'PLAYER'),
    'oldRole', 'CLIENT',
    'newRole', 'PLAYER'
  ),
  NOW()
WHERE EXISTS (SELECT 1 FROM "users" WHERE "role" = 'MASTER_ADMIN');
