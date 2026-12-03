# ODFun

OD Fun website project.

---

## Phase 3 Status: Foundation, Database, Auth & RBAC Core

**OD Fun** is a role-based, multi-level management platform with interconnected **Users/Hierarchy**, **Coins (1 Coin = 1 INR)**, **Differential P&L Share Distribution**, **Match & Session Commissions**, **Wallet & Append-Only Ledger**, **Cash Settlements**, **Games/Bets**, and **Reports** modules, built with a **mobile-first Hindi-English mixed UI**.

### Implemented in Phase 3
- **Application Stack:** Next.js 15 App Router (TypeScript), Tailwind CSS v4, shadcn/ui-style primitives, Zod, Prisma (`@prisma/client`), `ioredis`, `decimal.js`, Vitest, Playwright, Docker Compose (`postgres:16-alpine`, `redis:7-alpine`).
- **Database Schema & Protections:** Complete `prisma/schema.prisma`, initial SQL migration (`prisma/migrations/0001_init/migration.sql`) with `CHECK` constraints, partial unique index on `user_entitlements`, append-only triggers blocking `UPDATE`/`DELETE` on `ledger_entries` & `audit_logs`, and dev/test seed (`prisma/seed.ts`).
- **Authentication & Security:** Native Node 26 `Argon2id` password hashing, HTTP-only `odfun_session` cookies, Google OAuth 2.0 PKCE + state flow, TOTP 2-Step Verification (`setup`/`enable`/`verify`/`disable` + backup codes), password reset lifecycle, active device/session revocation, login history, Redis sliding-window rate limiting, and sanitized `audit_logs`.
- **6-Level Hierarchy & Server-Side RBAC:** `Master Admin → Sub Admin → Master → Super Agent → Agent → Client/Player` via `user_hierarchy_paths` closure table with strict downward visibility and `403` cross-branch/privilege-escalation protection.
- **Mobile-First Bilingual UI (`hi-en` / `en`):** Landing, Login, MFA, Forgot/Reset Password, responsive role shell (bottom nav + drawer on mobile, sidebar on desktop), role dashboards, downline user management, network tree, and security/session settings.

### Local Quick Start
```bash
# 1. Start PostgreSQL 16 & Redis 7
docker compose up -d

# 2. Configure local environment
cp .env.example .env

# 3. Install dependencies, apply migrations & seed dev/test hierarchy
cmd /c npm install
cmd /c npm run db:migrate:deploy
cmd /c npm run db:seed

# 4. Run development server & tests
cmd /c npm run dev
cmd /c npm test
cmd /c npm run test:e2e
```

### Documentation Index (`/docs`)

1. [PROJECT-AUDIT.md](./docs/PROJECT-AUDIT.md) — Repository, tech stack, and local environment audit
2. [PRD.md](./docs/PRD.md) — Product vision, personas, and scope
3. [BUSINESS-LOGIC.md](./docs/BUSINESS-LOGIC.md) — Confirmed financial rules & open questions (`Q1–Q10`)
4. [USER-ROLES.md](./docs/USER-ROLES.md) — 6-level hierarchy, RBAC summary, and branch isolation
5. [PERMISSION-MATRIX.md](./docs/PERMISSION-MATRIX.md) — Granular server-side role & scope permission matrix
6. [FINANCIAL-ARCHITECTURE.md](./docs/FINANCIAL-ARCHITECTURE.md) — Ledger invariants, accounting buckets, and reconciliation
7. [FINANCIAL-FLOWS.md](./docs/FINANCIAL-FLOWS.md) — Sequence & waterfall diagrams for Coins, P&L, Commissions & Cash
8. [DATABASE.md](./docs/DATABASE.md) — Proposed PostgreSQL schema, closure table, indexes
9. [DATABASE-ERD.md](./docs/DATABASE-ERD.md) — Complete relational ERD, keys, and transaction boundaries
10. [ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Proposed system architecture & tech stack
11. [ARCHITECTURE-DECISIONS.md](./docs/ARCHITECTURE-DECISIONS.md) — Architecture Decision Records (`ADR-001` to `ADR-007`)
12. [API.md](./docs/API.md) — Proposed REST API groups, idempotency, and error model
13. [UI-UX.md](./docs/UI-UX.md) — Mobile-first, Hindi-English mixed design system
14. [UI-NAVIGATION-MAP.md](./docs/UI-NAVIGATION-MAP.md) — Responsive navigation & bilingual route map
15. [PAGES-AND-MODULES.md](./docs/PAGES-AND-MODULES.md) — Role-wise dashboards, routes, and navigation
16. [SEO.md](./docs/SEO.md) — Public landing SEO vs. private portal `noindex` governance
17. [AUTH.md](./docs/AUTH.md) — Email/Password, Google Sign-In, TOTP 2FA, session & rate-limit security
18. [AUDIT-LOG.md](./docs/AUDIT-LOG.md) — Immutable security & financial audit trail
19. [INTEGRATIONS.md](./docs/INTEGRATIONS.md) — OAuth, mailer, odds/casino adapter interfaces
20. [TESTING.md](./docs/TESTING.md) — Financial invariants, concurrency, RBAC, and E2E test plan
21. [DEPLOYMENT.md](./docs/DEPLOYMENT.md) — Environments, CI/CD, PITR backups, and monitoring
22. [DEVELOPMENT-PLAN.md](./docs/DEVELOPMENT-PLAN.md) — Phased execution roadmap (Phase 1 → Phase 6)
