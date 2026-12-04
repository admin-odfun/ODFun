-- Phase 4.1: Master Admin Manual Coin Supply (COIN_SUPPLY) & Hierarchical User Management
-- Non-destructive additive migration preserving Phase 3 & Phase 4.0 data.

ALTER TYPE "LedgerCategory" ADD VALUE IF NOT EXISTS 'COIN_SUPPLY' AFTER 'OPENING_BALANCE';

ALTER TABLE "user_credentials"
    ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
