# ODFun

OD Fun website project.

---

## Phase 2 Status: Architecture Review & Finalization

**OD Fun** is a role-based, multi-level management platform with interconnected **Users/Hierarchy**, **Coins (1 Coin = 1 INR)**, **Differential P&L Share Distribution**, **Match & Session Commissions**, **Wallet & Append-Only Ledger**, **Cash Settlements**, **Games/Bets**, and **Reports** modules, built with a **mobile-first Hindi-English mixed UI**.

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
