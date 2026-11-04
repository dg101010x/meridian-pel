# Meridian

A business-insights app for small sellers: upload sales and stock CSVs, get a measured price
elasticity per product, a 30-day demand forecast, stock warnings, and a short plain-language summary.

The earlier FastAPI demo lives in `legacy/`.

## How a number gets on screen

1. **Upload** (`app/dashboard/workspace.tsx`): the CSV is parsed in the browser, columns are guessed and
   confirmed by the owner, rows are validated (`lib/data/intake.ts`). Rejected rows are counted by reason.
2. **Compute** (`app/api/uploads/route.ts`): rows are re-checked on the server, then
   - `lib/stats/elasticity.ts`: per-product log-log slope with robust standard errors, plus a pooled within-product estimate clustered by product. Products whose price barely moved are reported as "not enough data", not given a number.
   - `lib/stats/forecast.ts`: recent level plus a damped trend, with a range from past week-to-week misses.
   - `lib/stats/inventory.ts`: days of cover from the last 28 days of sales, reorder points, overstock.
   - When `LAEE_ENGINE_URL` and `LAEE_API_KEY` are set, the product-day rows (no names, addresses or
     coordinates) also go to the private LAEE engine, whose estimate is shown beside the in-app one. An engine
     failure is logged and the upload still succeeds with the in-app numbers.
   - `lib/verdict.ts` turns each product's range into one of three plain verdicts: hold, try a small rise, or run a price test.
     A fitted slope never becomes advice on its own: if fewer than three price changes lasted three weeks (`lib/stats/price-history.ts`),
     the verdict is "run a price test". Under each card, the price history shows which changes counted and how many are still needed.
     `lib/demo.ts` builds a made-up shop so the dashboard can be explored before uploading; nothing about it is stored.
3. **Summarise** (`lib/insights/data.ts`): a language model may only restate the computed facts. Every number
   in its reply must appear in those facts or the reply is discarded for fixed wording. The profile-only
   guidance (`lib/insights/initial.ts`) works the same way and is labelled "not measured".

A new upload of a kind (sales or stock) replaces the previous one, so results never mix overlapping exports.

## Run

```
cp .env.example .env.local   # fill in Supabase and (optionally) Hugging Face keys
npm install
npm run dev
npm test
```

Apply `supabase/migrations/` to your project first. Tenant isolation is row-level security through
`business_members`; computed results and AI insights are written by the server, either with the service role or, without one,
as rows signed with `RESULTS_SIGNING_KEY` and checked by `public.store_signed_result` under the user's own token.

## Connections

Shops can connect Square from the Data page instead of uploading CSVs. The owner ticks a consent box ("Meridian may
analyse this shop's sales to suggest prices for this shop only"), clicks **Connect Square**, and signs in at Square.
Item sales then sync into the same product-day rows a CSV makes (`lib/connectors/aggregate.ts`), using the posted
price (not revenue per unit), with discounts recorded as promotions and returns never counted as sales. Syncs run on
"Sync now", right after connecting, and at most once a day when the Data page is opened. A price the owner approves
(`POST /api/price-changes`) is recorded in `price_changes` and written back to the Square catalog.

- Code: `lib/connectors/` (`types.ts` is the provider-neutral interface; `square.ts` holds every Square call).
  Routes: `app/api/connect/square/{start,callback}`, `app/api/connect/[provider]/{sync,disconnect}`, `app/api/price-changes`.
- Tokens are encrypted with AES-256-GCM (`lib/connectors/crypto.ts`) and the browser cannot read the token columns.
  Apply `supabase/migrations/20261104000000_pos_connections.sql` first.
- Environment variables (server only): `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`, `SQUARE_ENV`
  (`sandbox` by default, or `production`), `CONNECTOR_TOKEN_KEY` (`openssl rand -base64 32`), and optionally
  `SQUARE_REDIRECT_URL`. Without the first, second and fourth, every connection route answers "Square is not set up yet".

**Testing in the Square sandbox.** Create a free app at developer.squareup.com, open its Sandbox tab, and copy the
sandbox Application ID and secret into the variables above with `SQUARE_ENV=sandbox`. Under OAuth, set the sandbox
redirect URL to `<your site>/api/connect/square/callback` (for local work, `http://localhost:3000/api/connect/square/callback`).
Open the sandbox test account's Seller Dashboard from the developer console in the same browser (Square's sandbox
sign-in uses that session), add a few items, and create paid test orders with the Orders and Payments APIs (test cards).
Then click Connect Square on the Data page and Sync now. Unit tests (`npm test`) use mocked HTTP and never call Square.

## The estimation engine

The estimation engine lives in a private repository and is never committed here. At build time
`scripts/fetch-engine.mjs` downloads the commit named in `engine.version` into `engine/` (git-ignored) using a
read-only token, `ENGINE_REPO_TOKEN`, set in the Vercel project. `api/v1/*.py` are thin HTTP entry points that call
into it, served by this same project: `/api/v1/health`, `/api/v1/selftest`, `/api/v1/estimate`, `/api/v1/ingest`
and `/api/v1/recommend`. Without the token the app still builds and those routes answer 503 "engine not installed".
To move to a newer engine, put its full commit hash in `engine.version`.

Environment variables: `ENGINE_REPO_TOKEN` (build only), `LAEE_API_KEY` (bearer key the app sends),
`LAEE_ENGINE_URL` (this project's own address), `RESULTS_SIGNING_KEY`.

## Limits

- Elasticities describe how this business's sales moved when its prices moved. Promotions, holidays and
  competitors are not separated out, and the dashboard says so.
- Up to 25,000 product-days per upload (after merging repeat product-days).
- The model is `meta-llama/Llama-3.1-8B-Instruct` through the Hugging Face router (`lib/ai/huggingface.ts`).
  `test_hf_models.py` is the older three-model comparison against the retired inference endpoint.
