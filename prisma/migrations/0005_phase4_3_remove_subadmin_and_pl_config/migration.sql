-- Phase 4.3: Non-Destructive Removal of SUB_ADMIN Tier & Reparenting MASTERs directly under MASTER_ADMIN
-- Option M-A: Preserve user IDs, Coin Wallet balances, Cash Ledger, Audit Logs, and historical ParentChildBalance
-- while freezing legacy SUB_ADMIN accounts under legacy_sub_admin_archives + is_archived = true.

-- 1. Schema extensions for archive traceability
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "is_archived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "archived_reason" VARCHAR(255);

CREATE INDEX IF NOT EXISTS "users_is_archived_role_status_idx"
  ON "users" ("is_archived", "role", "status");

CREATE TABLE IF NOT EXISTS "legacy_sub_admin_archives" (
  "id" UUID NOT NULL,
  "legacy_user_id" UUID NOT NULL,
  "original_username" VARCHAR(64) NOT NULL,
  "original_full_name" VARCHAR(120) NOT NULL,
  "original_parent_id" UUID,
  "original_role" VARCHAR(32) NOT NULL DEFAULT 'SUB_ADMIN',
  "original_status" VARCHAR(32) NOT NULL,
  "available_coins_at_archive" DECIMAL(18, 4) NOT NULL DEFAULT 0,
  "cash_net_at_archive" DECIMAL(18, 4) NOT NULL DEFAULT 0,
  "reparented_children_count" INTEGER NOT NULL DEFAULT 0,
  "reparented_children_ids" JSONB NOT NULL,
  "migration_batch_id" VARCHAR(64) NOT NULL,
  "archived_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "legacy_sub_admin_archives_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "legacy_sub_admin_archives_legacy_user_id_fkey"
    FOREIGN KEY ("legacy_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "legacy_sub_admin_archives_legacy_user_id_key"
  ON "legacy_sub_admin_archives" ("legacy_user_id");

-- 2. Integrity pre-checks before structural reparenting
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "users" s
    LEFT JOIN "users" p ON p."id" = s."parent_id"
    WHERE s."role"::text = 'SUB_ADMIN'
      AND (s."parent_id" IS NULL OR p."role"::text <> 'MASTER_ADMIN')
  ) THEN
    RAISE EXCEPTION 'Phase 4.3 migration aborted: Found SUB_ADMIN without valid MASTER_ADMIN parent.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "users" c
    JOIN "users" p ON p."id" = c."parent_id"
    WHERE p."role"::text = 'SUB_ADMIN'
      AND c."role"::text <> 'MASTER'
  ) THEN
    RAISE EXCEPTION 'Phase 4.3 migration aborted: Found direct child of SUB_ADMIN with non-MASTER role.';
  END IF;
END $$;

-- 3. Snapshot all legacy SUB_ADMIN accounts prior to reparenting & role transition
INSERT INTO "legacy_sub_admin_archives" (
  "id",
  "legacy_user_id",
  "original_username",
  "original_full_name",
  "original_parent_id",
  "original_role",
  "original_status",
  "available_coins_at_archive",
  "cash_net_at_archive",
  "reparented_children_count",
  "reparented_children_ids",
  "migration_batch_id",
  "archived_at"
)
SELECT
  gen_random_uuid(),
  s."id",
  s."username",
  s."full_name",
  s."parent_id",
  'SUB_ADMIN',
  s."status"::text,
  COALESCE(a."available_coins", 0),
  COALESCE((
    SELECT SUM(pcb."cash_net")
    FROM "parent_child_balances" pcb
    WHERE pcb."parent_user_id" = s."id" OR pcb."child_user_id" = s."id"
  ), 0),
  (SELECT COUNT(*)::int FROM "users" c WHERE c."parent_id" = s."id"),
  COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('id', c."id", 'username', c."username", 'role', c."role"::text)
      ORDER BY c."created_at"
    )
    FROM "users" c
    WHERE c."parent_id" = s."id"
  ), '[]'::jsonb),
  'PHASE_4_3_OPTION_MA',
  NOW()
FROM "users" s
LEFT JOIN "accounts" a ON a."user_id" = s."id"
WHERE s."role"::text = 'SUB_ADMIN'
ON CONFLICT ("legacy_user_id") DO NOTHING;

-- 4. Initialize parent_child_balances for newly direct MASTER_ADMIN -> MASTER edges (historical SUB_ADMIN rows untouched)
INSERT INTO "parent_child_balances" ("parent_user_id", "child_user_id", "updated_at")
SELECT p."parent_id", c."id", NOW()
FROM "users" c
JOIN "users" p ON p."id" = c."parent_id"
WHERE p."role"::text = 'SUB_ADMIN' AND p."parent_id" IS NOT NULL
ON CONFLICT ("parent_user_id", "child_user_id") DO NOTHING;

-- 5. Reparent direct MASTER children to original MASTER_ADMIN
UPDATE "users" c
SET "parent_id" = p."parent_id",
    "updated_at" = NOW()
FROM "users" p
WHERE c."parent_id" = p."id"
  AND p."role"::text = 'SUB_ADMIN'
  AND p."parent_id" IS NOT NULL;

-- 6. Rebuild closure depths cleanly: remove SUB_ADMIN -> descendant edges and decrement upper ancestor depths
UPDATE "user_hierarchy_paths" uhp
SET "depth" = uhp."depth" - 1
WHERE uhp."depth" > 1
  AND EXISTS (
    SELECT 1
    FROM "user_hierarchy_paths" subp
    JOIN "users" sub ON sub."id" = subp."ancestor_id"
    WHERE sub."role"::text = 'SUB_ADMIN'
      AND subp."descendant_id" = uhp."descendant_id"
      AND subp."depth" > 0
  )
  AND EXISTS (
    SELECT 1
    FROM "user_hierarchy_paths" up
    JOIN "users" sub ON sub."id" = up."descendant_id"
    WHERE sub."role"::text = 'SUB_ADMIN'
      AND up."ancestor_id" = uhp."ancestor_id"
      AND up."depth" > 0
  );

DELETE FROM "user_hierarchy_paths" uhp
USING "users" sub
WHERE uhp."ancestor_id" = sub."id"
  AND sub."role"::text = 'SUB_ADMIN'
  AND uhp."depth" > 0;

-- 7. Revoke any open sessions for archived SUB_ADMIN accounts & freeze them safely without altering Coin/Cash ledgers
UPDATE "auth_sessions"
SET "revoked_at" = NOW()
WHERE "revoked_at" IS NULL
  AND "user_id" IN (SELECT "id" FROM "users" WHERE "role"::text = 'SUB_ADMIN');

UPDATE "users"
SET "is_archived" = true,
    "archived_at" = NOW(),
    "archived_reason" = 'Phase 4.3 Option M-A: SUB_ADMIN tier removed; balances & historical ledger preserved frozen',
    "status" = 'LOCKED',
    "role" = 'MASTER'::"UserRole",
    "updated_at" = NOW()
WHERE "role"::text = 'SUB_ADMIN';

-- Ensure any historical future tables don't retain SUB_ADMIN string before enum swap
UPDATE "pl_share_distributions"
SET "role" = 'MASTER'::"UserRole"
WHERE "role"::text = 'SUB_ADMIN';

UPDATE "commission_distributions"
SET "role" = 'MASTER'::"UserRole"
WHERE "role"::text = 'SUB_ADMIN';

-- 8. Record immutable audit log of migration snapshot if legacy SUB_ADMIN accounts were archived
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
  'LEGACY_SUB_ADMIN_ARCHIVED_AND_REPARENTED',
  'SYSTEM_MIGRATION',
  'PHASE_4_3_OPTION_MA',
  jsonb_build_object(
    'archivedSubAdminCount', (SELECT COUNT(*) FROM "legacy_sub_admin_archives"),
    'reparentedMasterCount', (SELECT COALESCE(SUM("reparented_children_count"), 0) FROM "legacy_sub_admin_archives"),
    'totalFrozenCoinsPreserved', (SELECT COALESCE(SUM("available_coins_at_archive"), 0) FROM "legacy_sub_admin_archives")
  ),
  NOW()
WHERE EXISTS (SELECT 1 FROM "legacy_sub_admin_archives");

-- 9. Recreate UserRole enum cleanly removing SUB_ADMIN
CREATE TYPE "UserRole_new" AS ENUM ('MASTER_ADMIN', 'MASTER', 'SUPER_AGENT', 'AGENT', 'CLIENT');

ALTER TABLE "users"
  ALTER COLUMN "role" TYPE "UserRole_new" USING ("role"::text::"UserRole_new");

ALTER TABLE "pl_share_distributions"
  ALTER COLUMN "role" TYPE "UserRole_new" USING ("role"::text::"UserRole_new");

ALTER TABLE "commission_distributions"
  ALTER COLUMN "role" TYPE "UserRole_new" USING ("role"::text::"UserRole_new");

ALTER TYPE "UserRole" RENAME TO "UserRole_old";
ALTER TYPE "UserRole_new" RENAME TO "UserRole";
DROP TYPE "UserRole_old";
