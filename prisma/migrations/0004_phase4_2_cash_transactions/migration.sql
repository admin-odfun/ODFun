-- Phase 4.2: Cash Transaction Engine (Real Cash Received / Cash Paid & Shared Parent-Child Ledger)
-- Non-destructive incremental migration preserving all existing financial tables, records, and triggers.

-- 1. Create extensible PaymentMethod and CashTransactionStatus enums
CREATE TYPE "CashPaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'UPI', 'OTHER');
CREATE TYPE "CashTransactionStatus" AS ENUM (
    'RECORDED',
    'PENDING_CONFIRMATION',
    'CONFIRMED',
    'REJECTED',
    'REVERSED'
);

-- 2. Extend cash_transactions table cleanly
ALTER TABLE "cash_transactions"
    ADD COLUMN "financial_transaction_id" UUID,
    ADD COLUMN "payer_user_id" UUID,
    ADD COLUMN "receiver_user_id" UUID,
    ADD COLUMN "payment_method" "CashPaymentMethod" NOT NULL DEFAULT 'CASH',
    ADD COLUMN "external_ref" VARCHAR(120),
    ADD COLUMN "transaction_date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "status" "CashTransactionStatus" NOT NULL DEFAULT 'RECORDED';

-- Backfill any pre-existing rows safely before adding NOT NULL constraints on payer/receiver
UPDATE "cash_transactions"
SET
    "payer_user_id" = CASE
        WHEN "direction" = 'CHILD_TO_PARENT' THEN "child_user_id"
        ELSE "parent_user_id"
    END,
    "receiver_user_id" = CASE
        WHEN "direction" = 'CHILD_TO_PARENT' THEN "parent_user_id"
        ELSE "child_user_id"
    END,
    "payment_method" = CASE
        WHEN UPPER(COALESCE("payment_mode", '')) = 'UPI' THEN 'UPI'::"CashPaymentMethod"
        WHEN UPPER(COALESCE("payment_mode", '')) IN ('BANK', 'BANK_TRANSFER', 'IMPS', 'NEFT', 'RTGS') THEN 'BANK_TRANSFER'::"CashPaymentMethod"
        WHEN UPPER(COALESCE("payment_mode", '')) = 'OTHER' THEN 'OTHER'::"CashPaymentMethod"
        ELSE 'CASH'::"CashPaymentMethod"
    END,
    "transaction_date" = "created_at"
WHERE "payer_user_id" IS NULL OR "receiver_user_id" IS NULL;

ALTER TABLE "cash_transactions"
    ALTER COLUMN "payer_user_id" SET NOT NULL,
    ALTER COLUMN "receiver_user_id" SET NOT NULL;

-- 3. Unique constraints, foreign keys, and query indexes
CREATE UNIQUE INDEX "cash_transactions_financial_transaction_id_key"
    ON "cash_transactions"("financial_transaction_id");

CREATE INDEX "cash_transactions_payer_user_id_transaction_date_idx"
    ON "cash_transactions"("payer_user_id", "transaction_date" DESC);

CREATE INDEX "cash_transactions_receiver_user_id_transaction_date_idx"
    ON "cash_transactions"("receiver_user_id", "transaction_date" DESC);

CREATE INDEX "cash_transactions_status_transaction_date_idx"
    ON "cash_transactions"("status", "transaction_date" DESC);

ALTER TABLE "cash_transactions"
    ADD CONSTRAINT "cash_transactions_financial_transaction_id_fkey"
    FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "cash_transactions"
    ADD CONSTRAINT "cash_transactions_payer_user_id_fkey"
    FOREIGN KEY ("payer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_transactions"
    ADD CONSTRAINT "cash_transactions_receiver_user_id_fkey"
    FOREIGN KEY ("receiver_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. Integrity CHECK constraints
ALTER TABLE "cash_transactions"
    ADD CONSTRAINT "chk_cash_positive_amount"
    CHECK ("amount" > 0);

ALTER TABLE "cash_transactions"
    ADD CONSTRAINT "chk_cash_distinct_parties"
    CHECK ("parent_user_id" <> "child_user_id" AND "payer_user_id" <> "receiver_user_id");

ALTER TABLE "cash_transactions"
    ADD CONSTRAINT "chk_cash_direction_parties"
    CHECK (
        ("direction" = 'CHILD_TO_PARENT' AND "payer_user_id" = "child_user_id" AND "receiver_user_id" = "parent_user_id")
        OR
        ("direction" = 'PARENT_TO_CHILD' AND "payer_user_id" = "parent_user_id" AND "receiver_user_id" = "child_user_id")
    );

-- 5. Append-only immutability trigger on cash_transactions (permits status transition to REVERSED only)
CREATE OR REPLACE FUNCTION protect_cash_transaction_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Table % prohibits DELETE operations.', TG_TABLE_NAME;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.status <> 'REVERSED'
           AND NEW.status = 'REVERSED'
           AND NEW.id = OLD.id
           AND NEW.transaction_ref = OLD.transaction_ref
           AND NEW.idempotency_key = OLD.idempotency_key
           AND NEW.financial_transaction_id IS NOT DISTINCT FROM OLD.financial_transaction_id
           AND NEW.parent_user_id = OLD.parent_user_id
           AND NEW.child_user_id = OLD.child_user_id
           AND NEW.payer_user_id = OLD.payer_user_id
           AND NEW.receiver_user_id = OLD.receiver_user_id
           AND NEW.amount = OLD.amount
           AND NEW.direction = OLD.direction
           AND NEW.payment_method = OLD.payment_method
           AND NEW.payment_mode IS NOT DISTINCT FROM OLD.payment_mode
           AND NEW.external_ref IS NOT DISTINCT FROM OLD.external_ref
           AND NEW.transaction_date = OLD.transaction_date
           AND NEW.notes IS NOT DISTINCT FROM OLD.notes
           AND NEW.created_by = OLD.created_by
           AND NEW.created_at = OLD.created_at THEN
            RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Table % is immutable except for transitioning status to REVERSED.', TG_TABLE_NAME;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_cash_transactions_immutable"
    BEFORE UPDATE OR DELETE ON "cash_transactions"
    FOR EACH ROW EXECUTE FUNCTION protect_cash_transaction_immutability();
