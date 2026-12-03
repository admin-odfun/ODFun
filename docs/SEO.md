# SEO & Crawl Governance Strategy — OD Fun

## 1. Public vs. Private Route Separation

OD Fun is primarily a **private, authenticated multi-role operational portal** with a lightweight public entry surface. SEO must attractively present public pages while **strictly blocking search engine indexing of private dashboards, user routes, and financial endpoints**.

| Route Group | Indexing Policy | Robots / Header |
|---|---|---|
| `/` (Public Brand Landing), `/login` (if public entry) | `index, follow` (or `/` only) | Standard public meta tags |
| `/admin/*`, `/sub-admin/*`, `/master/*`, `/super-agent/*`, `/agent/*`, `/player/*` | **`noindex, nofollow, noarchive`** | `X-Robots-Tag: noindex, nofollow` HTTP header + `<meta name="robots" content="noindex, nofollow">` |
| `/api/*` | **`noindex, nofollow`** | `X-Robots-Tag: noindex` |
| `/forgot-password`, `/reset-password`, `/login/mfa` | `noindex, nofollow` | Prevent token/URL indexing |

---

## 2. Metadata & Technical SEO Baseline (Public Pages)

- **Dynamic Title & Meta Description:** Clear brand metadata for **OD Fun** (`<title>OD Fun — Platform Portal</title>`), canonical URLs, and clean OpenGraph (`og:title`, `og:description`, `og:type`) + Twitter cards for public landing pages.
- **`robots.txt`:** Explicitly `Disallow` all private portal prefixes (`/admin`, `/sub-admin`, `/master`, `/super-agent`, `/agent`, `/player`, `/api`, `/settings`).
- **`sitemap.xml`:** Include **only** intentional public pages (never expose internal user IDs, market IDs, or private paths).
- **Performance / Core Web Vitals:** Mobile-first rendering, minimal JS bundle on public entry, optimized WebP/AVIF assets, proper font display swap (`Noto Sans` / `Inter`).
- **Structured Data (`JSON-LD`):** `Organization` / `WebSite` schema on public landing page only.
