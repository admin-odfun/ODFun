-- CreateTable
CREATE TABLE "casino_game_category_configs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "game_category" VARCHAR(64) NOT NULL,
    "provider_code" VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    "casino_comm_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "configured_by" UUID NOT NULL,

    CONSTRAINT "casino_game_category_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "casino_game_category_configs_user_id_game_category_effectiv_idx" ON "casino_game_category_configs"("user_id", "game_category", "effective_to");

-- AddForeignKey
ALTER TABLE "casino_game_category_configs" ADD CONSTRAINT "casino_game_category_configs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "casino_game_category_configs" ADD CONSTRAINT "casino_game_category_configs_configured_by_fkey" FOREIGN KEY ("configured_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
