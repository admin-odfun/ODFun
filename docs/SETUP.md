# Setup & Environment Guide — OD Fun

## 1. Prerequisites
- Node.js 20+ / 22+
- Docker Desktop (for PostgreSQL 16 & Redis 7)

## 2. Local Environment Setup
1. Start database & cache:
   ```bash
   docker compose up -d
   ```
2. Copy `.env.example` to `.env` and set strong random values for `SESSION_SECRET` (32+ chars) and `MFA_ENCRYPTION_KEY` (64 hex chars).
3. Install dependencies and apply all 9 Prisma migrations:
   ```bash
   npm install
   npx prisma migrate deploy
   npm run db:seed
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```

## 3. Production / Staging Environment Variables
- `DATABASE_URL`: PostgreSQL 16+ connection string (with SSL & connection pooling in production).
- `REDIS_URL`: Redis 7+ connection string.
- `APP_URL`: Canonical `https://...` origin (used by CSRF `Origin` middleware).
- `CRON_SECRET`: 32+ char secret for `POST /api/v1/cron/reconcile`.
- `SMTP_URL` / `SMTP_FROM`: Optional SMTP configuration for password-reset emails.

## 4. Backup & Restore (`scripts/backup-postgres.sh`)
- Backup: `DATABASE_URL="..." BACKUP_DIR="/var/backups/odfun" ./scripts/backup-postgres.sh`
- Restore into an isolated empty database:
  ```bash
  pg_restore --clean --if-exists --no-owner --no-acl -d "$TARGET_DATABASE_URL" odfun_<timestamp>.dump
  npx prisma migrate status
  ```
