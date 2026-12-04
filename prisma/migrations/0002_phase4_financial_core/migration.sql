-- Phase 4.0: Financial Core Foundation (Immutable Ledger, Coin Wallet, Coin Allocation, Reconciliation)
-- Non-destructive incremental migration preserving 0001_init schema and data.

-- 1. Extend LedgerCategory enum with OPENING_BALANCE
ALTER TYPE "LedgerCategory" ADD VALUE IF NOT EXISTS 'OPENING_BALANCE' BEFORE 'COIN_ALLOCATION';

-- 2. New Financial Core enums
CREATE TYPE "FinancialTransactionStatus" AS ENUM ('POSTED', 'REVERSED');
CREATE TYPE "LedgerAccountScope" AS ENUM ('USER', 'SYSTEM_TREASURY');

-- 3. Create FinancialTransaction header table
CREATE TABLE "financial_transactions" (
    "id" UUID NOT NULL,
    "transaction_ref" VARCHAR(64) NOT NULL,
    "category" "LedgerCategory" NOT NULL,
    "status" "FinancialTransactionStatus" NOT NULL DEFAULT 'POSTED',
    "total_debit" DECIMAL(18,4) NOT NULL,
    "total_credit" DECIMAL(18,4) NOT NULL,
    "reference_type" VARCHAR(40) NOT NULL,
    "reference_id" UUID NOT NULL,
    "reverses_transaction_id" UUID,
    "description" TEXT,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_transactions_pkey" PRIMARY KEY ("id")
);

-- 4. Extend coin_allocations with optional FK to financial_transactions
ALTER TABLE "coin_allocations"
    ADD COLUMN "financial_transaction_id" UUID;

-- 5. Extend ledger_entries for double-entry system treasury & transaction header linkage
ALTER TABLE "ledger_entries"
    ADD COLUMN "financial_transaction_id" UUID,
    ADD COLUMN "account_scope" "LedgerAccountScope" NOT NULL DEFAULT 'USER',
    ALTER COLUMN "account_user_id" DROP NOT NULL;

-- 6. Unique constraints & performance indexes
CREATE UNIQUE INDEX "financial_transactions_transaction_ref_key"
    ON "financial_transactions"("transaction_ref");

CREATE UNIQUE INDEX "financial_transactions_reverses_transaction_id_key"
    ON "financial_transactions"("reverses_transaction_id");

CREATE UNIQUE INDEX "financial_transactions_idempotency_key_key"
    ON "financial_transactions"("idempotency_key");

CREATE INDEX "financial_transactions_category_created_at_idx"
    ON "financial_transactions"("category", "created_at" DESC);

CREATE INDEX "financial_transactions_reference_type_reference_id_idx"
    ON "financial_transactions"("reference_type", "reference_id");

CREATE INDEX "financial_transactions_created_at_idx"
    ON "financial_transactions"("created_at" DESC);

CREATE UNIQUE INDEX "coin_allocations_financial_transaction_id_key"
    ON "coin_allocations"("financial_transaction_id");

CREATE INDEX "ledger_entries_account_user_id_bucket_created_at_idx"
    ON "ledger_entries"("account_user_id", "bucket", "created_at" DESC);

CREATE INDEX "ledger_entries_financial_transaction_id_idx"
    ON "ledger_entries"("financial_transaction_id");

-- 7. Foreign Keys
ALTER TABLE "financial_transactions"
    ADD CONSTRAINT "financial_transactions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "financial_transactions"
    ADD CONSTRAINT "financial_transactions_reverses_transaction_id_fkey"
    FOREIGN KEY ("reverses_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "coin_allocations"
    ADD CONSTRAINT "coin_allocations_financial_transaction_id_fkey"
    FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ledger_entries"
    ADD CONSTRAINT "ledger_entries_financial_transaction_id_fkey"
    FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 8. Integrity CHECK constraints
ALTER TABLE "financial_transactions"
    ADD CONSTRAINT "chk_ft_balanced_positive"
    CHECK ("total_debit" = "total_credit" AND "total_debit" > 0);

ALTER TABLE "ledger_entries"
    ADD CONSTRAINT "chk_ledger_account_scope_integrity"
    CHECK (
        ("account_scope" = 'USER' AND "account_user_id" IS NOT NULL)
        OR
        ("account_scope" = 'SYSTEM_TREASURY' AND "account_user_id" IS NULL)
    );

-- 9. Protect financial_transactions against deletion or mutation (except POSTED -> REVERSED)
CREATE OR REPLACE FUNCTION protect_financial_transaction_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Table % prohibits DELETE operations.', TG_TABLE_NAME;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'POSTED'
           AND NEW.status = 'REVERSED'
           AND NEW.id = OLD.id
           AND NEW.transaction_ref = OLD.transaction_ref
           AND NEW.category = OLD.category
           AND NEW.total_debit = OLD.total_debit
           AND NEW.total_credit = OLD.total_credit
           AND NEW.reference_type = OLD.reference_type
           AND NEW.reference_id = OLD.reference_id
           AND NEW.reverses_transaction_id IS NOT DISTINCT FROM OLD.reverses_transaction_id
           AND NEW.description IS NOT DISTINCT FROM OLD.description
           AND NEW.idempotency_key = OLD.idempotency_key
           AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
           AND NEW.created_at = OLD.created_at THEN
            RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Table % is immutable except for POSTED -> REVERSED status transition.', TG_TABLE_NAME;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_financial_transactions_immutable"
    BEFORE UPDATE OR DELETE ON "financial_transactions"
    FOR EACH ROW EXECUTE FUNCTION protect_financial_transaction_immutability();

-- 10. Append-only balancing offset for any pre-Phase-4 Phase 3 integration trigger test rows
DO $$
DECLARE
    rec RECORD;
    acct_bal NUMERIC(18,4);
BEGIN
    FOR rec IN
        SELECT le.id, le.entry_group_id, le.account_user_id, le.direction, le.bucket, le.amount, le.reference_id
        FROM "ledger_entries" le
        WHERE le.reference_type = 'TEST'
          AND le.category = 'ADJUSTMENT'
          AND le.financial_transaction_id IS NULL
          AND le.reverses_entry_id IS NULL
          AND le.account_user_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM "ledger_entries" rev WHERE rev.reverses_entry_id = le.id
          )
    LOOP
        SELECT available_coins INTO acct_bal FROM "accounts" WHERE user_id = rec.account_user_id;
        INSERT INTO "ledger_entries" (
            "entry_group_id",
            "account_scope",
            "account_user_id",
            "direction",
            "bucket",
            "category",
            "amount",
            "bucket_balance_after",
            "reference_type",
            "reference_id",
            "reverses_entry_id",
            "idempotency_key"
        ) VALUES (
            rec.entry_group_id,
            'USER',
            rec.account_user_id,
            CASE WHEN rec.direction = 'CREDIT' THEN 'DEBIT'::"LedgerDirection" ELSE 'CREDIT'::"LedgerDirection" END,
            rec.bucket,
            'REVERSAL'::"LedgerCategory",
            rec.amount,
            COALESCE(acct_bal, 0),
            'PHASE3_TEST_OFFSET',
            rec.reference_id,
            rec.id,
            'phase3-test-offset-' || rec.id::text
        );
    END LOOP;
END $$;
