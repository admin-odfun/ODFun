# Mobile-First UI & Navigation Map — OD Fun

## 1. Responsive Shell Architecture

- **Global Brand Layer:** Centered `10%` opacity OD Fun logo watermark on the lowest back layer (`z-0`), official OD Fun logo in headers & sidebars, uncropped square favicon, `BrandLoader` transitions, and cricket industry accents (ball, bats, wickets, kit helmet, pitch boundary).

```mermaid
flowchart TB
    Auth{"Authenticated?"} -- No --> Pub["Public Entry (/ , /login , /login/mfa , /forgot-password , /reset-password)"]
    Auth -- Yes --> Shell["Responsive Portal Shell (Role-Scoped)"]

    Shell --> Mob["Mobile < 768px: Sticky Top Bar + Fixed Bottom Nav (4-5 items) + Slide-Over Menu Drawer"]
    Shell --> Tab["Tablet 768-1023px: Top Bar + Collapsible Navigation Rail"]
    Shell --> Desk["Desktop >= 1024px: Persistent Left Sidebar + Top Header (Locale, Balance Pill, Profile)"]
```

---

## 2. Role-Wise Navigation Map (Bilingual `hi-en` Labels)

### 2.1 Master Admin (`/admin/*`)
- **Desktop Sidebar / Mobile Drawer:**
  1. `Dashboard / डैशबोर्ड` (`/admin/dashboard`)
  2. `Sub Admins / सब-एडमिन` (`/users?role=SUB_ADMIN`)
  3. `Hierarchy Tree / नेटवर्क ट्री` (`/hierarchy`)
  4. `Coins & Wallet / कॉइन्स` (`/coins`)
  5. `Markets & Bets / मैच व सेशन` (`/markets`)
  6. `Shares & Commissions / शेयर व कमीशन` (`/commissions`)
  7. `Ledger & Cash / खाता व कैश` (`/ledger`, `/cash`)
  8. `Reports & Reconciliation / रिपोर्ट्स` (`/reports`)
  9. `Audit Logs / ऑडिट लॉग` (`/audit-logs`)
  10. `Security / सुरक्षा` (`/settings/security`)
- **Mobile Bottom Bar (5 Primary Tabs):** `Home`, `Users`, `Coins`, `Markets`, `More (Drawer)`

### 2.2 Sub Admin (`/sub-admin/*`), Master (`/master/*`), Super Agent (`/super-agent/*`)
- **Desktop Sidebar / Mobile Drawer:**
  1. `Dashboard / डैशबोर्ड`
  2. `Downline Users / डाउनलाइन` (`/users`)
  3. `Coins / कॉइन्स` (`/coins`)
  4. `P&L Share & Comm / शेयर व कमीशन` (`/reports/pl`, `/commissions`)
  5. `Ledger & Cash / खाता व कैश` (`/ledger`, `/cash`)
  6. `Branch Bets / बेट्स` (`/bets`)
  7. `Branch Audit / ऑडिट` (`/audit-logs`)
  8. `Security / सुरक्षा` (`/settings/security`)
- **Mobile Bottom Bar (5 Primary Tabs):** `Home`, `Downline`, `Coins`, `Ledger`, `More (Drawer)`

### 2.3 Agent (`/agent/*`)
- **Desktop Sidebar / Mobile Drawer:**
  1. `Dashboard / डैशबोर्ड` (`/agent/dashboard`)
  2. `Clients / खिलाड़ी` (`/users?role=CLIENT`)
  3. `Allocate Coins / कॉइन्स भेजें` (`/coins`)
  4. `Player Bets / खिलाड़ी बेट्स` (`/bets`)
  5. `Ledger & Cash / खाता व कैश` (`/ledger`, `/cash`)
  6. `Commissions / कमीशन` (`/commissions`)
  7. `Security / सुरक्षा` (`/settings/security`)
- **Mobile Bottom Bar (5 Primary Tabs):** `Home`, `Clients`, `Coins`, `Ledger`, `More (Drawer)`

### 2.4 Client / Player (`/player/*`)
- **Desktop Sidebar / Mobile Drawer:**
  1. `Lobby / होम` (`/player/dashboard`)
  2. `Matches & Sessions / गेम्स` (`/markets`)
  3. `My Bets / मेरी बेट्स` (`/bets`)
  4. `Wallet & Ledger / वॉलेट व खाता` (`/ledger`)
  5. `Security & Profile / सुरक्षा` (`/settings/security`)
- **Mobile Bottom Bar (5 Primary Tabs):** `Lobby`, `Games`, `My Bets`, `Wallet`, `Profile`

---

## 3. Screen Design Standards (All Modules)

1. **Mobile Card Transformation:** Every data table (`Ledger`, `Users`, `Coin Transfers`, `Bets`, `Commissions`, `Audit Logs`) renders as stacked, scannable cards below `768px` with expand-for-details (`Ref ID`, `Entitlement Differential`, `Balance After`).
2. **Filter Bar Pattern:** Sticky mobile filter button opening a bottom sheet (`Search`, `Date Range`, `Bucket/Type`, `Status`, `Sort`), collapsing into an inline toolbar on desktop.
3. **Sensitive Action Confirmation Modal:** Required before `Allocate Coins`, `Update P&L/Commission %`, `Suspend/Lock User`, `Record Cash`, `Settle Market`, or `Reverse Ledger Entry`, showing before/after summary in Hindi-English.
4. **Feedback States:** Skeleton loaders, clear Hindi-English empty states, actionable error alerts with `requestId`, and `44×44px` minimum touch targets.
