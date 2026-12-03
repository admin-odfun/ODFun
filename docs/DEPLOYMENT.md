# Deployment & Operations Guide — OD Fun (Proposed)

## 1. Environment Strategy

| Environment | Purpose | Infrastructure |
|---|---|---|
| **Local Dev** | Feature work & unit/integration tests | Node.js `v26+`, Docker Compose (PostgreSQL 16 + Redis) |
| **Staging** | Stakeholder UAT, mobile testing, load/reconciliation tests | Managed App Host + Managed PostgreSQL + Redis (separate secrets & DB) |
| **Production** | Live OD Fun platform | HTTPS/TLS, Managed PostgreSQL (automated PITR backups), Managed Redis, Automated CI/CD |

> [!NOTE]
> Local Windows note from Phase 1 audit: Default PowerShell execution policy blocks `.ps1` npm wrappers (`npm.ps1`); use `cmd /c npm ...` or set user-scoped `RemoteSigned` policy during local development.

---

## 2. CI/CD Pipeline (GitHub Actions — Planned)

1. **Pull Request Gate:** Typecheck (`tsc --noEmit`), Lint, Unit tests, DB Integration tests (PostgreSQL service container), Build check.
2. **Migration Safety:** Versioned forward-only SQL/ORM migrations tested against staging prior to production promotion.
3. **Zero-Downtime Rollout:** Health check endpoint (`/api/health` verifying app + DB + Redis readiness), automated rollback on failed health probe.

---

## 3. Backup, Monitoring & Security Ops

- **Database Backups:** Automated daily snapshots + Point-In-Time Recovery (PITR) WAL archiving for PostgreSQL; periodic restore drills.
- **Reconciliation Cron:** Scheduled financial invariant job checking ledger sums vs. account balances, alerting Master Admin on any discrepancy.
- **Secrets & Environment Variables:** `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MFA_ENCRYPTION_KEY`, `SMTP_*` injected solely via host secret manager (never in Git).
- **Logging & Alerts:** Structured JSON logs with `requestId` (scrubbed of passwords/tokens), alerting on 5xx spikes, brute-force lockouts, and failed settlements.
