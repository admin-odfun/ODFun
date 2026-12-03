-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('MASTER_ADMIN', 'SUB_ADMIN', 'MASTER', 'SUPER_AGENT', 'AGENT', 'CLIENT');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'LOCKED', 'BET_LOCKED');

-- CreateEnum
CREATE TYPE "AuthMethod" AS ENUM ('PASSWORD', 'GOOGLE', 'MFA');

-- CreateEnum
CREATE TYPE "MfaType" AS ENUM ('TOTP');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "LedgerBucket" AS ENUM ('COINS', 'WALLET', 'EXPOSURE', 'PL_SHARE', 'MATCH_COMM', 'SESSION_COMM', 'CASINO_COMM', 'CASH');

-- CreateEnum
CREATE TYPE "LedgerCategory" AS ENUM ('COIN_ALLOCATION', 'COIN_RECLAIM', 'BET_LOCK', 'BET_SETTLEMENT', 'PL_SHARE', 'MATCH_COMMISSION', 'SESSION_COMMISSION', 'CASINO_COMMISSION', 'CASH_SETTLEMENT', 'REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "CoinDirection" AS ENUM ('ALLOCATE', 'RECLAIM');

-- CreateEnum
CREATE TYPE "CashDirection" AS ENUM ('CHILD_TO_PARENT', 'PARENT_TO_CHILD');

-- CreateEnum
CREATE TYPE "MarketType" AS ENUM ('MATCH', 'SESSION', 'CASINO');

-- CreateEnum
CREATE TYPE "MarketStatus" AS ENUM ('OPEN', 'SUSPENDED', 'SETTLED', 'VOID');

-- CreateEnum
CREATE TYPE "BetType" AS ENUM ('MATCH', 'SESSION', 'CASINO');

-- CreateEnum
CREATE TYPE "BetSide" AS ENUM ('BACK', 'LAY', 'YES', 'NO');

-- CreateEnum
CREATE TYPE "BetStatus" AS ENUM ('OPEN', 'WON', 'LOST', 'VOID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CommissionType" AS ENUM ('MATCH', 'SESSION', 'CASINO');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('PASS', 'DISCREPANCY');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "email" VARCHAR(255),
    "phone" VARCHAR(20),
    "full_name" VARCHAR(120) NOT NULL,
    "role" "UserRole" NOT NULL,
    "parent_id" UUID,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "preferred_locale" VARCHAR(10) NOT NULL DEFAULT 'hi-en',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_hierarchy_paths" (
    "ancestor_id" UUID NOT NULL,
    "descendant_id" UUID NOT NULL,
    "depth" SMALLINT NOT NULL,

    CONSTRAINT "user_hierarchy_paths_pkey" PRIMARY KEY ("ancestor_id","descendant_id")
);

-- CreateTable
CREATE TABLE "user_credentials" (
    "user_id" UUID NOT NULL,
    "password_hash" TEXT NOT NULL,
    "password_updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),

    CONSTRAINT "user_credentials_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "oauth_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "provider_account_id" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_factors" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "MfaType" NOT NULL DEFAULT 'TOTP',
    "encrypted_secret" TEXT NOT NULL,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "backup_codes_hash" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_factors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_challenges" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "device_name" VARCHAR(160),
    "user_agent" TEXT,
    "ip_address" VARCHAR(64),
    "last_active_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_history" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "identifier_attempted" VARCHAR(255) NOT NULL,
    "auth_method" "AuthMethod" NOT NULL,
    "success" BOOLEAN NOT NULL,
    "failure_reason" VARCHAR(120),
    "ip_address" VARCHAR(64),
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_entitlements" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "pl_share_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "match_comm_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "session_comm_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "casino_comm_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "configured_by" UUID NOT NULL,

    CONSTRAINT "user_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "user_id" UUID NOT NULL,
    "available_coins" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "allocated_coins_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "wallet_balance" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "exposure_locked" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "version" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "parent_child_balances" (
    "parent_user_id" UUID NOT NULL,
    "child_user_id" UUID NOT NULL,
    "coin_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "pl_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "match_comm_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "session_comm_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "casino_comm_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "cash_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "parent_child_balances_pkey" PRIMARY KEY ("parent_user_id","child_user_id")
);

-- CreateTable
CREATE TABLE "coin_allocations" (
    "id" UUID NOT NULL,
    "transaction_ref" VARCHAR(64) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "from_user_id" UUID NOT NULL,
    "to_user_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "direction" "CoinDirection" NOT NULL,
    "remarks" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coin_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_transactions" (
    "id" UUID NOT NULL,
    "transaction_ref" VARCHAR(64) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "parent_user_id" UUID NOT NULL,
    "child_user_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "direction" "CashDirection" NOT NULL,
    "payment_mode" VARCHAR(40),
    "notes" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" BIGSERIAL NOT NULL,
    "entry_group_id" UUID NOT NULL,
    "account_user_id" UUID NOT NULL,
    "counterparty_user_id" UUID,
    "direction" "LedgerDirection" NOT NULL,
    "bucket" "LedgerBucket" NOT NULL,
    "category" "LedgerCategory" NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "bucket_balance_after" DECIMAL(18,4) NOT NULL,
    "reference_type" VARCHAR(40) NOT NULL,
    "reference_id" UUID NOT NULL,
    "reverses_entry_id" BIGINT,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "markets" (
    "id" UUID NOT NULL,
    "sport_or_category" VARCHAR(64) NOT NULL,
    "event_name" VARCHAR(200) NOT NULL,
    "market_type" "MarketType" NOT NULL,
    "status" "MarketStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "markets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_settlements" (
    "id" UUID NOT NULL,
    "market_id" UUID NOT NULL,
    "settlement_key" VARCHAR(128) NOT NULL,
    "declared_result" VARCHAR(160) NOT NULL,
    "settled_by" UUID NOT NULL,
    "settled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bets" (
    "id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "market_id" UUID NOT NULL,
    "bet_type" "BetType" NOT NULL,
    "selection" VARCHAR(160) NOT NULL,
    "side" "BetSide" NOT NULL,
    "odds_or_run" DECIMAL(12,4) NOT NULL,
    "stake" DECIMAL(18,4) NOT NULL,
    "liability" DECIMAL(18,4) NOT NULL,
    "potential_profit" DECIMAL(18,4) NOT NULL,
    "status" "BetStatus" NOT NULL DEFAULT 'OPEN',
    "player_net_pl" DECIMAL(18,4),
    "entitlement_snapshot" JSONB,
    "placed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "bets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pl_share_distributions" (
    "id" UUID NOT NULL,
    "bet_id" UUID NOT NULL,
    "beneficiary_user_id" UUID NOT NULL,
    "role" "UserRole" NOT NULL,
    "cumulative_pct" DECIMAL(7,4) NOT NULL,
    "retained_differential_pct" DECIMAL(7,4) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pl_share_distributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_distributions" (
    "id" UUID NOT NULL,
    "bet_id" UUID NOT NULL,
    "commission_type" "CommissionType" NOT NULL,
    "beneficiary_user_id" UUID NOT NULL,
    "role" "UserRole" NOT NULL,
    "rate_pct" DECIMAL(7,4) NOT NULL,
    "basis_amount" DECIMAL(18,4) NOT NULL,
    "commission_amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_distributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "endpoint" VARCHAR(120) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "request_hash" VARCHAR(128) NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_role" VARCHAR(32),
    "action" VARCHAR(80) NOT NULL,
    "target_type" VARCHAR(40) NOT NULL,
    "target_id" VARCHAR(64),
    "before_state" JSONB,
    "after_state" JSONB,
    "ip_address" VARCHAR(64),
    "user_agent" TEXT,
    "request_id" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "status" "ReconciliationStatus" NOT NULL,
    "discrepancies_count" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB NOT NULL,
    "run_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_parent_id_idx" ON "users"("parent_id");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE INDEX "user_hierarchy_paths_ancestor_id_depth_descendant_id_idx" ON "user_hierarchy_paths"("ancestor_id", "depth", "descendant_id");

-- CreateIndex
CREATE INDEX "user_hierarchy_paths_descendant_id_idx" ON "user_hierarchy_paths"("descendant_id");

-- CreateIndex
CREATE INDEX "oauth_accounts_user_id_idx" ON "oauth_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_accounts_provider_provider_account_id_key" ON "oauth_accounts"("provider", "provider_account_id");

-- CreateIndex
CREATE INDEX "mfa_factors_user_id_is_verified_idx" ON "mfa_factors"("user_id", "is_verified");

-- CreateIndex
CREATE UNIQUE INDEX "mfa_challenges_token_hash_key" ON "mfa_challenges"("token_hash");

-- CreateIndex
CREATE INDEX "mfa_challenges_user_id_expires_at_idx" ON "mfa_challenges"("user_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_token_hash_key" ON "auth_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "auth_sessions_user_id_revoked_at_expires_at_idx" ON "auth_sessions"("user_id", "revoked_at", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_expires_at_idx" ON "password_reset_tokens"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "login_history_user_id_created_at_idx" ON "login_history"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "login_history_created_at_idx" ON "login_history"("created_at" DESC);

-- CreateIndex
CREATE INDEX "user_entitlements_user_id_effective_to_idx" ON "user_entitlements"("user_id", "effective_to");

-- CreateIndex
CREATE INDEX "parent_child_balances_child_user_id_idx" ON "parent_child_balances"("child_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "coin_allocations_transaction_ref_key" ON "coin_allocations"("transaction_ref");

-- CreateIndex
CREATE UNIQUE INDEX "coin_allocations_idempotency_key_key" ON "coin_allocations"("idempotency_key");

-- CreateIndex
CREATE INDEX "coin_allocations_from_user_id_created_at_idx" ON "coin_allocations"("from_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "coin_allocations_to_user_id_created_at_idx" ON "coin_allocations"("to_user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cash_transactions_transaction_ref_key" ON "cash_transactions"("transaction_ref");

-- CreateIndex
CREATE UNIQUE INDEX "cash_transactions_idempotency_key_key" ON "cash_transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "cash_transactions_parent_user_id_child_user_id_created_at_idx" ON "cash_transactions"("parent_user_id", "child_user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_reverses_entry_id_key" ON "ledger_entries"("reverses_entry_id");

-- CreateIndex
CREATE INDEX "ledger_entries_account_user_id_created_at_idx" ON "ledger_entries"("account_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ledger_entries_entry_group_id_idx" ON "ledger_entries"("entry_group_id");

-- CreateIndex
CREATE INDEX "ledger_entries_reference_type_reference_id_idx" ON "ledger_entries"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "markets_market_type_status_idx" ON "markets"("market_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "market_settlements_settlement_key_key" ON "market_settlements"("settlement_key");

-- CreateIndex
CREATE INDEX "market_settlements_market_id_idx" ON "market_settlements"("market_id");

-- CreateIndex
CREATE INDEX "bets_player_id_status_placed_at_idx" ON "bets"("player_id", "status", "placed_at" DESC);

-- CreateIndex
CREATE INDEX "bets_market_id_status_idx" ON "bets"("market_id", "status");

-- CreateIndex
CREATE INDEX "pl_share_distributions_beneficiary_user_id_created_at_idx" ON "pl_share_distributions"("beneficiary_user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "pl_share_distributions_bet_id_beneficiary_user_id_key" ON "pl_share_distributions"("bet_id", "beneficiary_user_id");

-- CreateIndex
CREATE INDEX "commission_distributions_beneficiary_user_id_commission_typ_idx" ON "commission_distributions"("beneficiary_user_id", "commission_type", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "commission_distributions_bet_id_commission_type_beneficiary_key" ON "commission_distributions"("bet_id", "commission_type", "beneficiary_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_actor_user_id_endpoint_idempotency_key_key" ON "idempotency_records"("actor_user_id", "endpoint", "idempotency_key");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_target_type_target_id_idx" ON "audit_logs"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);

-- CreateIndex
CREATE INDEX "reconciliation_runs_run_at_idx" ON "reconciliation_runs"("run_at" DESC);

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_hierarchy_paths" ADD CONSTRAINT "user_hierarchy_paths_ancestor_id_fkey" FOREIGN KEY ("ancestor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_hierarchy_paths" ADD CONSTRAINT "user_hierarchy_paths_descendant_id_fkey" FOREIGN KEY ("descendant_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_credentials" ADD CONSTRAINT "user_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_accounts" ADD CONSTRAINT "oauth_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mfa_factors" ADD CONSTRAINT "mfa_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mfa_challenges" ADD CONSTRAINT "mfa_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "login_history" ADD CONSTRAINT "login_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_entitlements" ADD CONSTRAINT "user_entitlements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_entitlements" ADD CONSTRAINT "user_entitlements_configured_by_fkey" FOREIGN KEY ("configured_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parent_child_balances" ADD CONSTRAINT "parent_child_balances_parent_user_id_fkey" FOREIGN KEY ("parent_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parent_child_balances" ADD CONSTRAINT "parent_child_balances_child_user_id_fkey" FOREIGN KEY ("child_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coin_allocations" ADD CONSTRAINT "coin_allocations_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coin_allocations" ADD CONSTRAINT "coin_allocations_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coin_allocations" ADD CONSTRAINT "coin_allocations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_parent_user_id_fkey" FOREIGN KEY ("parent_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_child_user_id_fkey" FOREIGN KEY ("child_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_user_id_fkey" FOREIGN KEY ("account_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_counterparty_user_id_fkey" FOREIGN KEY ("counterparty_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reverses_entry_id_fkey" FOREIGN KEY ("reverses_entry_id") REFERENCES "ledger_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_settlements" ADD CONSTRAINT "market_settlements_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "markets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_settlements" ADD CONSTRAINT "market_settlements_settled_by_fkey" FOREIGN KEY ("settled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bets" ADD CONSTRAINT "bets_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bets" ADD CONSTRAINT "bets_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "markets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pl_share_distributions" ADD CONSTRAINT "pl_share_distributions_bet_id_fkey" FOREIGN KEY ("bet_id") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pl_share_distributions" ADD CONSTRAINT "pl_share_distributions_beneficiary_user_id_fkey" FOREIGN KEY ("beneficiary_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_distributions" ADD CONSTRAINT "commission_distributions_bet_id_fkey" FOREIGN KEY ("bet_id") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_distributions" ADD CONSTRAINT "commission_distributions_beneficiary_user_id_fkey" FOREIGN KEY ("beneficiary_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Phase 3 Custom PostgreSQL Constraints, Partial Indexes & Append-Only Triggers

CREATE UNIQUE INDEX "user_entitlements_active_user_key"
  ON "user_entitlements" ("user_id")
  WHERE "effective_to" IS NULL;

ALTER TABLE "user_hierarchy_paths"
  ADD CONSTRAINT "chk_hierarchy_depth_nonneg" CHECK ("depth" >= 0);

ALTER TABLE "user_entitlements"
  ADD CONSTRAINT "chk_entitlements_pl_range" CHECK ("pl_share_pct" >= 0 AND "pl_share_pct" <= 100),
  ADD CONSTRAINT "chk_entitlements_comm_nonneg" CHECK ("match_comm_pct" >= 0 AND "session_comm_pct" >= 0 AND "casino_comm_pct" >= 0);

ALTER TABLE "accounts"
  ADD CONSTRAINT "chk_accounts_balances_nonneg" CHECK ("available_coins" >= 0 AND "wallet_balance" >= 0 AND "exposure_locked" >= 0);

ALTER TABLE "coin_allocations"
  ADD CONSTRAINT "chk_coin_amount_pos" CHECK ("amount" > 0);

ALTER TABLE "cash_transactions"
  ADD CONSTRAINT "chk_cash_amount_pos" CHECK ("amount" > 0);

ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "chk_ledger_amount_pos" CHECK ("amount" > 0);

CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % operations are prohibited.', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_ledger_entries_immutable"
  BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

CREATE TRIGGER "trg_audit_logs_immutable"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
