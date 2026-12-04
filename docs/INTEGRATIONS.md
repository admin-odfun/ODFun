# External Integrations & Extension Points — OD Fun

## 1. Current State (Through Phase 10)
- **Google OAuth 2.0 PKCE (`src/server/auth/google.ts`):** Implemented server-side OAuth/PKCE flow (`GET /api/v1/auth/google`, `GET /api/v1/auth/google/callback`), gated by `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` environment variables.
- **CSV Report Export (`src/server/finance/reports.service.ts`):** Implemented server-side RFC 4180 UTF-8 BOM (`\uFEFF`) CSV export (`GET /api/v1/reports/export`) supporting up to `5,000` rows per request across 10 report types.
- **Casino Category & Provider Overrides (`CasinoGameCategoryConfig`):** Implemented in `prisma/schema.prisma` (`providerCode`, `gameCategory`) and `commission-policy.service.ts` for manual admin-settled `CASINO` markets, ready for future provider feed integration.
- **Scheduled Cron Webhook (`POST /api/v1/cron/reconcile`):** Implemented with constant-time `CRON_SECRET` bearer verification (`src/server/auth/cron.ts`) for external schedulers (e.g., GitHub Actions / Cloud Scheduler).
- **SMTP / Transactional Mailer:** Environment placeholders (`SMTP_URL`, `SMTP_FROM`) added to `.env.example` and `src/lib/env.ts`; live email dispatch for `POST /api/v1/auth/password/forgot` remains pending SMTP provider credentials.

---

## 2. Planned / Deferred External Integrations

| Integration | Purpose | Current Status |
|---|---|---|
| **SMTP / Transactional Mailer** | Password reset links, MFA/security notices | Env placeholders ready (`SMTP_URL`, `SMTP_FROM`); dispatch pending SMTP setup |
| **Sports / Match & Session Odds Feed** | Automated live market odds and result feeds | Deferred (`Q9`); markets are currently admin-created and settled via `/api/v1/markets` |
| **External Casino Provider Adapter** | Game launch & round settlement callbacks | Deferred; internal `CASINO` market + `CasinoGameCategoryConfig` + `CasinoCommissionStrategy` active |
| **APM / Error Monitoring (e.g., Sentry)** | Centralized error & alert tracking | Pending staging/production infrastructure provisioning |

---

## 3. Integration Design Rules (Anti-Corruption Layer)
1. **Adapter Isolation:** External market/casino providers never write directly to `accounts` or `ledger_entries`. All callbacks must validate cryptographic signatures/API keys, normalize payloads, and invoke internal idempotent Domain Services.
2. **Webhook Idempotency:** Every external settlement callback must map `(provider, external_tx_id)` to a `UNIQUE` idempotency key.
3. **Graceful Degradation:** Timeout, circuit breaker, and dead-letter retry queues prevent external feed outages from corrupting local balances.
