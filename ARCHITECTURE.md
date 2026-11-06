# Technical architecture: Meridian and LAEE

> Architecture notes for `dg101010x/price-elasticity-predictor` (the Meridian application) and its private analysis package, `dg101010x/laee-engine`. This document describes the repository state inspected on 2026-11-06. The engine is private and is pinned by the application; implementation details here are based on its source and API contract, not on a vendored copy in this repository.

## 1. System overview

Meridian is a multi-business web application for small sellers. It accepts sales and stock data, computes operational statistics in the application, stores tenant-scoped uploads/results in Supabase, and presents product-level price guidance and evidence. LAEE (Local Adaptive Elasticity Engine) is the Python estimation package that adds a richer, independently versioned estimate, evidence analysis, and an optional owner-ready presentation payload.

The app and engine are separate source repositories but are deployed together in the Meridian Vercel project: during the Next.js build, the app downloads an exact LAEE commit into an ignored `engine/` directory. Python function shims under `api/v1/` import that package. Thus the current main integration is an in-project, server-side Python API—not a browser-to-engine request or an independently deployed LAEE service. The app calls its own `/api/v1/estimate` endpoint from the upload route. The version is pinned in `engine.version` (currently `48dece2d2d68d3e5b1cde3f3c62de4a78c2aedbe`); the engine repository's `main` can advance independently.

```text
Browser (Next.js / React)
  ├─ CSV parsing, column mapping, preview ───────────────┐
  ├─ authenticated dashboard and product views          │
  └─ Supabase Auth session                               │
                                                         ▼
Meridian Next.js server routes (Vercel Node functions)
  ├─ authenticate user + check business membership     │
  ├─ revalidate/normalize rows                          │
  ├─ in-app estimates: elasticity, forecast, inventory  │
  ├─ optional grounded narrative                        │
  ├─ optional LAEE call ── HTTP to same deployment ─────┼──► /api/v1/estimate
  └─ persist uploads/results                             │      Python shim -> vendored-at-build LAEE package
                                                         │      validation -> analysis pipeline -> JSON response
                                                         ▼
Supabase Postgres / Auth (RLS tenant boundary)
  ├─ businesses and business_members
  ├─ data_uploads and sales/inventory observations
  └─ computed_results and ai_insights
```

## 2. Meridian application

### Stack and runtime

- **Web:** TypeScript, Next.js 16 App Router, React 19; Tailwind CSS 4.
- **Data and identity:** Supabase Auth and Postgres via `@supabase/supabase-js`; PostgreSQL row-level security (RLS) is the tenant boundary.
- **Statistical code:** in-app TypeScript implementations; LAEE Python package is separately pinned and loaded into Vercel Python functions.
- **Narrative:** Hugging Face model adapter, with deterministic fixed-text fallback. The model is not the calculator.
- **Tests:** Vitest for the TypeScript application. The repository also has a Python model-comparison script and legacy Python tests/code.

### Important code areas

```text
app/
  (auth)/, auth/       sign-in and auth callbacks
  b/[businessId]/      business-scoped signed-in shell, context and pages
  dashboard/           product workspace, product picker, inbox and result views
  onboarding/          business setup
  api/uploads/          authenticated upload, validation, compute and persistence
  api/why/              product-result explanation endpoint
  api/insights/         profile/data insight endpoints
  api/v1/               Python HTTP entry points for the private LAEE package
  api/square/           Square connect routes (feature/config gated)
lib/
  data/                 CSV normalization and server-side row checks
  stats/                elasticity, demand forecast, inventory, price-history logic
  insights/             facts, model prompts, response validation and fallbacks
  ai/                   provider adapter for Hugging Face
  engine.ts             LAEE request/response contract and defensive parser
  view.ts               validation/parsing of the LAEE presentation payload
  results-store.ts      server-side result writes (admin or signed RPC)
  supabase*.ts          user/admin Supabase clients
  square/               Square connection/security helpers
supabase/migrations/    tenant schema, RLS policies and signed-result RPC
scripts/fetch-engine.mjs exact-commit download of private LAEE source at build time
legacy/                earlier FastAPI demo, not the current app runtime
```

### Upload and computation flow

1. `app/dashboard/workspace.tsx` and the Data page provide the upload experience. `lib/data/intake.ts` parses CSV (quoted cells, escaped quotes, BOM, comma/semicolon/tab delimiters), guesses column mappings, and normalizes sales/inventory. Ambiguous dates are rejected rather than guessed. Repeated product/day sales are merged at unit-weighted average price; zero-unit observations are retained. The app limit is 25,000 product-days.
2. The browser sends normalized rows to `POST app/api/uploads/route.ts` with the business ID and upload kind. The route extracts the bearer token, validates it with Supabase Auth, checks the allowlist and loads the business through the user's client/RLS. `lib/data/process.ts` repeats row validation at the server boundary; client checks are not trusted.
3. `computeResults()` invokes `lib/stats/elasticity.ts`, `forecast.ts`, and `inventory.ts`. Elasticity fits a per-product log-log slope, reports robust standard errors/ranges, and computes a pooled within-product estimate with product-clustered errors. Zero-sales rows are excluded from log regressions. Products with too little history or price variation are explicitly marked insufficient; price history has separate thresholds for what counts as a lasting change. The 30-day forecast uses recent level and damped trend; inventory analysis derives days of cover/reorder/overstock flags.
4. If `LAEE_ENGINE_URL` and `LAEE_API_KEY` are configured, `lib/engine.ts` maps sales rows to the engine contract (`product_id`, `date`, `price`, `units`) and sends `POST /api/v1/estimate`, with `include_view: true`. It sends business context such as industry/country/competition scope and an optional price-point description, not the shop name, street address, or coordinates. It times out before the Vercel route's limit. The route treats LAEE as additive: failure is logged and included as an engine error, while in-app results still allow the upload to complete.
5. Upload and observation rows are stored, the previous upload of the same kind is replaced, and `lib/insights/data.ts` builds a bounded set of computed facts. Hugging Face may phrase a short summary, but `validateData()` rejects ungrounded numbers and causal claims; fixed wording over those facts is the fallback.
6. `computed_results` and `ai_insights` are persisted through the service-role client when configured. Without it, `lib/results-store.ts` HMAC-signs rows and calls `public.store_signed_result`, which verifies signature, freshness, and the caller's membership. The dashboard reads business-scoped data under RLS. `lib/engine.ts` validates LAEE response blocks defensively, tolerating older engine versions and dropping malformed optional fields rather than trusting them.
7. `app/dashboard/workspace.tsx` renders product recommendations and supporting price history. If a valid LAEE `view` exists, it is parsed by `lib/view.ts` and renders the engine-authored inbox, tiles, price points and evidence runway; otherwise the application view remains usable. A model-generated response never independently creates a measured estimate.

### Data model and security boundaries

The primary tenant entity is `businesses`; `business_members` controls membership. Migrations define `data_uploads`, `sales_observations`, `inventory_observations`, `computed_results`, and `ai_insights`, with business membership checks in RLS policies. Observations reference both business and upload, and a new upload replaces the previous upload of the same kind. Results are JSON payloads keyed by result kind; insights record their grounding facts/source.

User-scoped Supabase clients carry the signed-in access token and rely on RLS. The service-role client is server-only and optional. For the signed-write fallback, the browser cannot directly insert computed results/insights: the RPC verifies HMAC using the Vault secret `results_signing_key`, a 10-minute age limit, and business membership before inserting. Secrets belong in deployment environment configuration, never source control. The engine API key is used only server-side.

Square-related code is a separate, gated integration surface. The `/connect` and `/api/square/*` foundation is configured off unless `CONNECT_ENABLED=true`. Do not assume the separate POS sync/price write-back proposal is part of this architecture unless it has merged and its required migrations and credentials have been enabled.

### Deployment and configuration

Vercel runs the Next.js app and Python functions from one project. `vercel.json` runs `node scripts/fetch-engine.mjs && next build`; the fetch script validates a full commit hash, fetches only that commit from private `dg101010x/laee-engine` using read-only `ENGINE_REPO_TOKEN`, verifies the checked-out SHA, and removes `.git`. With no token the app can still build, but engine endpoints return 503 `engine_not_installed`; if a configured fetch fails, the build fails rather than silently shipping a different engine. Python functions include `engine/src/**`, have a 60-second platform limit, and use Python 3.12.

Main application configuration includes `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, optional server-only `SUPABASE_SERVICE_ROLE_KEY`, `RESULTS_SIGNING_KEY`, `HF_TOKEN`, `ENGINE_REPO_TOKEN` (build time), and the LAEE app-call settings `LAEE_ENGINE_URL` / `LAEE_API_KEY`. The README describes `LAEE_ENGINE_URL` as the app's own deployment address for these Python routes. `requirements.txt` pins the Python runtime dependencies used by those routes.

## 3. LAEE engine

### Package and responsibilities

LAEE is a private Python package (`src/laee`, Python >=3.11) using NumPy, SciPy, pandas, and Pydantic. Scikit-learn and H3 are optional extras (`ml`, `geo`). The package owns the statistical pipeline and service contract; it does not own Meridian's user sessions, database writes, browser UI, or tenant authorization. It is designed to return additive, explainable outputs and to preserve the data-only estimate distinctly from any benchmark/prior-adjusted result.

```text
api/v1/                         thin Vercel Python function entry points
src/laee/
  schema.py                     canonical column names and price-derived/control sets
  pipeline.py                   input preparation, estimation stages and response assembly
  service/                      HTTP handlers, auth, serialization, optional Supabase source
  identification/                PPML/OLS/DML, event studies, DiD, evidence tiers and diagnostics
  priors/                       admissibility, literature/benchmark priors, combination and guardrails
  presentation/                 typed owner-facing ViewPayload builder
  features/                     behavioral price-point features and leakage checks
  ingestion/, normalization/    panel preparation and normalization
  optimization/                 constrained price recommendation logic
  geo/                          optional geographic features
  simulation/, synthetic.py      simulation and deterministic test data
  models/, types.py              domain/result types
  pipeline_behavioral_adapter.py optional behavior-stage adapter
 tests/                          unit, contract, simulation and regression tests
 docs/                           service API/schema and research specifications
 research*, reports/             research notes and reports; excluded from function bundle
```

### Service/API boundary

The five route shims (`health.py`, `selftest.py`, `ingest.py`, `estimate.py`, `recommend.py`) delegate to `laee.service.handlers`; they contain no estimator logic. The shared handler is transport-independent: it accepts parsed inputs and returns `(status, body)`, while `serve()` adapts it to Vercel's `BaseHTTPRequestHandler`. It enforces methods, body/row limits, JSON validation, authentication, no-store JSON responses, and allowlisted CORS. `/health` is public and minimally revealing; other endpoints require a constant-time bearer-key comparison and fail closed if `LAEE_API_KEY` is unset.

`POST /api/v1/estimate` accepts either inline observations or an explicitly supported Supabase upload source. Required columns are product ID, date, price and units; unit cost, promotion flag and discount percentage are optional. Request parsing rejects invalid shapes and caps engine requests at 200,000 observations (the Vercel request-body cap is lower). The optional stored-upload path obtains URL and anon key only from server environment, forwards the caller's Supabase token, and lets Supabase RLS make the access decision; it does not accept a caller-selected host.

Routes:

- `GET /api/v1/health`: liveness and version/configuration indicators.
- `GET|POST /api/v1/selftest`: authorized deterministic synthetic run and dependency/version checks.
- `POST /api/v1/ingest`: normalize/inspect input and report readiness without estimating.
- `POST /api/v1/estimate`: business and product estimates, optional prior/event-study/identification/behavioral blocks, and optionally `view`.
- `POST /api/v1/recommend`: constrained decision calculation for one product, from an existing estimate and product context. Missing unit cost prevents a profit-based price recommendation.

### Estimation and evidence pipeline

`laee.pipeline` normalizes a product/date panel, checks usable observations and price changes, detects/excludes suspect rows (including outliers and possible stockouts), and creates a data-only business estimate and optional per-product estimates. The documented interim business estimator is two-way fixed-effects Poisson pseudo-maximum-likelihood (`twfe_ppml`), with clustered uncertainty; comparison estimates can include TWFE OLS and DML. Rows/days and thresholds are part of the output contract, not hidden assumptions. In particular, documented eligibility includes at least 56 business dates, three qualifying persistent price changes across two products for the business estimate; a counted change is >=3% and held >=21 days. Product eligibility has its own longer-history requirements.

Additional result stages are explicit and additive:

- **Prior adjustment:** built-in, published-research/business-group priors (no request-time network lookup) can produce `prior_adjusted`; if own data are unusable, `prior_only` is labeled as a benchmark, not a shop measurement. Labels and `guardrails` encode the own-data share and whether the number may inform a price recommendation or only a small test.
- **Event study and identification:** lasting price changes get a before/after study; a separate fixed-rule tier (1 strongest through 7 no useful evidence) explains why and how to strengthen the design. Displayability is explicit, and the app fails closed if evidence is not rated/displayable.
- **Behavioral response:** an optional, default-off time-blocked/cross-fitted DML stage examines behavioral price-point zones (such as charm endings). Price-derived variables are prohibited as controls to prevent leakage. Its adapter is deliberately failure-isolated: an optional-stage error becomes a fixed-text error block and does not invalidate the core estimate. API inputs for competitor price/tax are not currently passed through the normal preparation/request path (a documented limitation), and the application does not request this stage.
- **Owner view:** when `options.include_view` is true, `laee.presentation.build_view()` creates a Pydantic payload of recommendation cards, guard cards, plain-language explanations, numbers/facts, price-reaction status, evidence progress, tiles, and summary. Unit cost is required for profit/floor calculations; without it those values are omitted. View failure returns null plus a warning, without failing estimation. Meridian requests this option and consumes the payload when it matches its parser.
- **Recommendation:** the distinct recommendation operation uses estimate, current price, expected quantity, optional cost and price constraints to determine change/hold/test or an inability to recommend. It does not turn a literature benchmark into a measured effect.

The API response carries `model_version`, `computed_at`, method/diagnostics and explicit status/reasons/warnings. `confidence` is currently null with `confidence_status: not_calibrated`; clients should not display a calibrated confidence score. The TypeScript client in `lib/engine.ts` keeps these distinctions and treats unknown/malformed optional data conservatively.

### Engine deployment/testing

The engine can be run/tested with Python and pytest (`.venv/bin/python -m pytest -q`; installation details are in the private repository's project configuration and `HANDOFF.md`). Its own Vercel configuration supports the same Python-function routes and excludes tests/docs/research from the deployment bundle. In the integrated Meridian deployment, however, the source is fetched by the application build and bundled there. Engine and application commits therefore have separate release coordinates: update `engine.version` deliberately, then build/test the app against the new pinned commit.

## 4. Operational caveats and known limits

- Both the in-app and LAEE elasticity results are observational, not randomized pricing experiments. Promotions, seasonality, competitor moves, inventory availability, and price-setting decisions can confound associations; LAEE reports guards/evidence rather than removing that limitation by wording.
- The in-app estimate and LAEE's estimate use different implementations and estimands. They are shown as separate reads; do not silently substitute one for the other.
- Do not use prior-only or guarded results as standalone pricing advice. LAEE's response contract explicitly distinguishes measured business estimates from benchmarks and carries recommendation guardrails.
- The optional behavioral-response stage is off by default and has documented runtime/identification limits; a handoff notes that the default HGB learner requires the optional scikit-learn dependency and that the app does not request this stage.
- A small in-app 25,000-row cap is the practical upload path. Although LAEE accepts more rows at its request parser, Vercel's HTTP body/function limits still govern production requests.
- LAEE's research/specification material and source are private. This architecture note is a summary, not a replacement for the engine's API docs, specifications, `HANDOFF.md`, or tests. Recheck those when changing the pipeline or pin.

## 5. Tests and verification entry points

- Meridian TypeScript suite: `npm test` (`vitest run`); `npm run build` for production Next.js build.
- LAEE engine suite: `python -m pytest -q` from its configured environment.
- Engine health checks after a deployment: `GET /api/v1/health`, then authenticated `GET /api/v1/selftest`.
- Contract-sensitive tests should cover row parsing, status and reason codes, finite estimates/intervals, prior-vs-measurement separation, event-study display rules, malformed optional blocks, view schema, HMAC-signed writes, tenant isolation/RLS, and graceful LAEE failure. See `lib/engine.test.ts`, `lib/view.test.ts`, app route tests, and engine `tests/`.

## Source references

- [Meridian README](https://github.com/dg101010x/price-elasticity-predictor/blob/main/README.md)
- [Meridian upload route](https://github.com/dg101010x/price-elasticity-predictor/blob/main/app/api/uploads/route.ts)
- [Meridian engine client](https://github.com/dg101010x/price-elasticity-predictor/blob/main/lib/engine.ts)
- [Meridian build-time engine fetch](https://github.com/dg101010x/price-elasticity-predictor/blob/main/scripts/fetch-engine.mjs)
- [Meridian database schema migration](https://github.com/dg101010x/price-elasticity-predictor/blob/main/supabase/migrations/20261006000000_business_insights_schema.sql)
- [LAEE service API contract](https://github.com/dg101010x/laee-engine/blob/main/docs/service-api.md)
- [LAEE service handlers](https://github.com/dg101010x/laee-engine/blob/main/src/laee/service/handlers.py)
- [LAEE pipeline](https://github.com/dg101010x/laee-engine/blob/main/src/laee/pipeline.py)
- [LAEE handoff and current known gaps](https://github.com/dg101010x/laee-engine/blob/main/HANDOFF.md)
