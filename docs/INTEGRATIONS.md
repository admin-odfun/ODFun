# External Integrations & Extension Points — OD Fun

## 1. Current State
Per the Phase 1 audit, **no external integrations exist** in the repository yet.

---

## 2. Planned Integrations & Interfaces

| Integration | Purpose | Status / Notes |
|---|---|---|
| **Google OAuth 2.0 / OIDC** | Google Sign-In authentication | Confirmed requirement (`AUTH.md`); requires Google Cloud OAuth Client ID/Secret in Phase 3 |
| **Email / Transactional Mailer** | Password reset links, MFA alerts, security notices | Needed if email recovery is enabled (e.g., Resend / Postmark / SES / SMTP) |
| **Sports / Match & Session Feed** | Live match markets, odds, and session result feeds | **Pending Q9:** Confirm whether Phase 3/5 starts with internal/manual market settlement or a third-party odds API |
| **Casino Provider Adapter** | Casino game launch, round callbacks, Casino Commission hooks | **Deferred:** Designed via isolated `CasinoIntegrationAdapter` & `CasinoCommissionStrategy` interfaces for later specification |
| **Report Exports** | CSV / PDF statement & reconciliation exports | Server-side streaming export bounded by hierarchy authorization |

---

## 3. Integration Design Rules (Anti-Corruption Layer)

1. **Adapter Isolation:** External market/casino providers never write directly to `accounts` or `ledger_entries`. All external callbacks validate cryptographic signatures/API keys, normalize payloads, and invoke internal idempotent Domain Services (`BetService`, `LedgerService`).
2. **Webhook Idempotency:** Every external settlement callback must map `(provider, external_tx_id)` to a `UNIQUE` idempotency key.
3. **Graceful Degradation:** Timeout, circuit breaker, and dead-letter retry queues prevent external feed outages from corrupting local balances.
