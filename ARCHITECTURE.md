# Architecture

How Meridian is put together: the web app in this repository, and the estimation engine (LAEE) it calls.
The engine's source is private. This page describes what it does and the contract the app relies on, not how
it is implemented.

## 1. System overview

```mermaid
flowchart LR
  accTitle: Meridian system overview
  accDescr: The browser talks to Next.js server routes, which store data in Supabase and call the private engine through Python functions in the same Vercel project.

  subgraph Browser
    UI[Next.js / React UI<br/>CSV parsing, column mapping, dashboard]
    SC["/showcase<br/>in-browser estimator on a sample shop"]
  end

  subgraph Vercel["Vercel project (one deployment)"]
    API[Next.js server routes<br/>auth, validation, in-app statistics]
    PY[Python functions /api/v1/*<br/>thin entry points]
    ENG[(LAEE engine<br/>private, fetched at build time)]
  end

  DB[(Supabase<br/>Postgres + Auth, row-level security)]
  SQ[Square POS<br/>optional, owner-connected]

  UI -->|bearer token| API
  API --> DB
  API -->|server-side only| PY --> ENG
  API <-->|OAuth, owner-approved price changes| SQ
```

- **Browser:** parses and previews CSVs, renders results. The `/showcase` page runs the public estimator on a
  made-up shop entirely in the browser and sends nothing anywhere.
- **Server routes:** check the signed-in user and their business membership, re-validate every row (client checks
  are never trusted), compute the in-app statistics, and store results.
- **Engine:** at build time the exact engine commit pinned in `engine.version` is downloaded into a git-ignored
  folder and served by Python functions in the same project. It is never committed to this repository. Without the
  build credential the app still builds and the engine routes answer `503 engine_not_installed`.
- **Database:** Supabase Postgres. Row-level security is the tenant boundary.

## 2. The web app (this repository)

| Area | Path | What it does |
| --- | --- | --- |
| Upload and intake | `app/dashboard/`, `lib/data/` | CSV parsing (quotes, BOM, `,` `;` tab), column guessing, validation. Ambiguous dates are rejected, not guessed. Up to 25,000 product-days. |
| In-app statistics | `lib/stats/` | Per-product log-log elasticity with robust standard errors, a pooled estimate, a 30-day forecast with a range, inventory cover and reorder points. |
| Verdicts | `lib/verdict.ts`, `lib/stats/price-history.ts` | Turns a range into hold, try a small rise, or run a test. A fit never becomes advice unless enough lasting price changes back it. |
| Engine client | `lib/engine.ts`, `lib/view.ts` | Sends product-day rows to the engine and parses its reply defensively; malformed optional blocks are dropped, not trusted. |
| Plain-language summaries | `lib/insights/`, `lib/ai/` | A language model may only restate computed facts. Any number not in those facts gets the reply discarded for fixed wording. |
| Result storage | `lib/results-store.ts`, `supabase/migrations/` | Server-only writes, either with the service role or as HMAC-signed rows checked by a database function. |
| Square (optional) | `lib/square/`, `app/api/square/`, `app/connect/` | Off unless enabled. OAuth with encrypted tokens, product-day sales import, and price changes that happen only after the owner approves each one. A signed webhook marks a connection revoked and erases its tokens when the merchant removes the app in Square. |
| Showcase | `app/showcase/` | An interactive tour of the method on a sample shop, computed in the browser. |

### Security boundaries

- Every server route validates the Supabase session and the allowlist, then checks business or connection ownership.
- Computed results, AI insights and Square data are written only by the server. Signed-in users can read their own
  rows and nothing else.
- Secrets live in deployment environment settings, never in source. The engine key and Square tokens are server-only;
  Square tokens are encrypted at rest (AES-256-GCM).
- A Square price change is read from the server's stored result, never from the browser. It needs the owner's
  confirmation, is refused if Square's live price differs from what Meridian last saw, and is recorded in an audit table.

## 3. The engine (LAEE), at contract level

LAEE ("Local Adaptive Elasticity Engine") is a Python package that produces a richer, independently versioned
estimate than the in-app one, together with the evidence behind it.

**What it does, in outline**

- Builds a product-by-day panel and screens out rows that would mislead (for example outliers and likely stock-outs).
- Estimates how sales respond to price for the business and per product with a fixed-effects count model, with
  clustered uncertainty and comparison estimators as cross-checks.
- Studies each lasting price change before and after, and grades the strength of the evidence on a fixed 1 to 7 scale.
- Keeps the data-only estimate separate from any estimate adjusted by published research benchmarks. A
  benchmark-only answer is labelled as a benchmark, never as a measurement of the shop.
- Applies guardrails: whether a number may inform a price change or only a small test, and price floors when unit
  costs are known.
- Does not report a confidence score until one is calibrated.

**API used by the app** (all JSON, `Cache-Control: no-store`)

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /api/v1/health` | public | Liveness and version. |
| `GET\|POST /api/v1/selftest` | bearer key | Runs the engine on synthetic data with a known answer. |
| `POST /api/v1/ingest` | bearer key | Checks input readiness without estimating. |
| `POST /api/v1/estimate` | bearer key | Business and product estimates, evidence blocks, and optionally an owner-ready `view`. |
| `POST /api/v1/recommend` | bearer key | A constrained price decision for one product from an existing estimate. |

Input rows need `product_id`, `date`, `price` and `units`; unit cost, promotion flag and discount are optional. The
app sends no shop names, addresses or coordinates. Every response carries `model_version`, `computed_at`, status
and reason codes. Key checks use a constant-time comparison and fail closed when the key is unset.

## 4. Limits

- Both the in-app and engine estimates are observational, not randomized experiments. Seasonality, competitors and
  stock-outs can still confound them, so results come with evidence grades and guardrails rather than certainty.
- The in-app estimator does not separate promotions from regular price changes when it fits; it only declines to
  count promotions as price changes. Its two-number read is shown beside the engine's, never swapped for it.
- Upload size is capped at 25,000 product-days.

## 5. Tests

- App: `npm test` (Vitest), `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- Engine after a deploy: `GET /api/v1/health`, then an authenticated `GET /api/v1/selftest`.
