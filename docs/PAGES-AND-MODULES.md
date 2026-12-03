# Pages, Navigation & Role Dashboards — OD Fun

*(See [UI-NAVIGATION-MAP.md](./UI-NAVIGATION-MAP.md) for the complete responsive mobile/tablet/desktop shell and bilingual `hi-en` menu labels.)*

## 1. Public & Auth Pages
| Route | Page | Purpose |
|---|---|---|
| `/` | Landing / Portal Entry | Clean brand entry redirecting authenticated users to their role dashboard |
| `/login` | Sign In | Email/Username + Password, Google Sign-In, link to Forgot Password |
| `/login/mfa` | 2-Step Verification | TOTP 6-digit code or backup recovery code challenge |
| `/forgot-password` | Password Recovery | Request reset link/OTP |
| `/reset-password` | Reset Password | Set new password + revoke older sessions |

---

## 2. Role-Wise Interactive Dashboards & Navigation

All authenticated dashboards render strictly authorized branch data only.

### 2.1 Master Admin (`/admin/dashboard`)
- **KPI Cards:** Total System Users (by role), Master Available & Allocated Coins, System Net P&L, Match Commission Total, Session Commission Total, Global Receivables/Payables, Active Markets/Bets.
- **Analytics & Widgets:** Branch-wise Sub Admin comparison, Daily Reconciliation health badge, Recent Critical Audit Events, Recent Transactions.
- **Sidebar / Bottom Nav:** `Dashboard`, `Sub Admins`, `Coins & Ledger`, `Markets & Settlement`, `Commissions`, `Cash & Reconciliation`, `Audit Logs`, `Security & Settings`.

### 2.2 Sub Admin (`/sub-admin/dashboard`)
- **KPI Cards:** Total Branch Users + Direct Masters, Available Coins, Allocated Coins, Retained P&L Share (e.g. differential %), Match Comm Earned, Session Comm Earned, Receivable/Payable vs. Master Admin & Masters.
- **Nav:** `Dashboard`, `Masters & Downline`, `Coins`, `P&L & Commissions`, `Ledger & Cash`, `Branch Reports`, `Security`.

### 2.3 Master (`/master/dashboard`)
- **KPI Cards:** Branch Users + Direct Super Agents, Available & Allocated Coins, Differential P&L Share, Match & Session Commissions, Receivable/Payable, Recent Activity.
- **Nav:** `Dashboard`, `Super Agents & Downline`, `Coins`, `P&L & Commissions`, `Ledger & Cash`, `Reports`, `Security`.

### 2.4 Super Agent (`/super-agent/dashboard`)
- **KPI Cards:** Branch Users + Direct Agents, Available & Allocated Coins, Differential P&L Share, Match & Session Commissions, Receivable/Payable, Recent Transactions.
- **Nav:** `Dashboard`, `Agents & Downline`, `Coins`, `P&L & Commissions`, `Ledger & Cash`, `Reports`, `Security`.

### 2.5 Agent (`/agent/dashboard`)
- **KPI Cards:** Total & Active Clients/Players, Available Coins, Allocated Coins to Players, Agent P&L Share, Match Comm, Session Comm, Client Receivables/Payables, Recent Player Activity.
- **Nav:** `Dashboard`, `Clients / Players`, `Allocate Coins`, `Player Bets`, `Ledger & Cash`, `Commissions`, `Security`.

### 2.6 Client / Player (`/player/dashboard`)
- **KPI Cards:** Wallet Balance (`Coins = INR`), Current Exposure (`Locked`), Today's Net P&L, Active Open Bets count, Recent Settlements.
- **Nav (Mobile Bottom Bar):** `Home / Lobby`, `Markets (Match/Session)`, `My Bets`, `Wallet & Ledger`, `Profile & Security`.

---

## 3. Shared Feature Modules (Role-Scoped)

1. **User Management (`/users`, `/users/[id]`):** Create direct child, edit status (`Active` / `Suspended` / `Bet-Locked`), configure P&L Share % & Match/Session/Casino Commission % (strictly capped by parent's own entitlement).
2. **Coins & Wallet (`/coins`):** Allocate Coins form with live balance validation, confirmation modal, unique `transaction_ref` receipt, filterable transfer history.
3. **Ledger & Statements (`/ledger`):** Unified debit/credit ledger with tabs for `All`, `Coins`, `P&L Share`, `Match Comm`, `Session Comm`, `Casino Comm`, and `Cash`.
4. **Cash & Receivable/Payable (`/cash`):** Direct parent-child settlement ledger (`Lena` / `Dena`), record Cash Paid/Received, view net outstanding.
5. **Commission Statements (`/commissions`):** Separate Match Commission (loss-only, per match bet), Session Commission (all eligible bets, per bet), and Casino placeholder tab.
6. **Games & Markets (`/markets`, `/bets`):** Mobile-friendly odds/session bet slip, live exposure preview, settled bet breakdown.
7. **Account Security (`/settings/security`):** Enable/disable 2FA (TOTP), view/revoke active devices & sessions, review login history, change password.
