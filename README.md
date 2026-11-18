# Meridian: price-elasticity insights for small shops

**Measures how a shop's customers react to its prices, says how sure it is, and refuses to guess when the data is thin.**

[![CI](https://github.com/dg101010x/price-elasticity-predictor/actions/workflows/ci.yml/badge.svg)](https://github.com/dg101010x/price-elasticity-predictor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/demo-try%20the%20showcase-ea580c)](https://price-elasticity-predictor-git-showcase-dg101010xs-projects.vercel.app/showcase)

[**Try the interactive showcase**](https://price-elasticity-predictor-git-showcase-dg101010xs-projects.vercel.app/showcase) ·
[How it works](#how-it-works) · [Architecture](ARCHITECTURE.md) · [Run locally](#run-locally)

[![The Meridian showcase: if you change a price, what happens to sales?](docs/assets/showcase-hero.png)](https://price-elasticity-predictor-git-showcase-dg101010xs-projects.vercel.app/showcase)

> [!NOTE]
> Meridian is a student project and is not affiliated with Google's open-source marketing-mix library of the same name.

## The problem

A corner shop owner who raises the price of bread wants to know one thing: will they sell less, and by how much?
Big retailers answer that with pricing teams and controlled experiments. Small shops guess. Meridian reads the
sales a shop already has and turns them into a measured answer, with an honest range around it.

## What it does

- **Measures price elasticity per product:** how strongly sales move when a price moves, as one number with a likely range.
- **Says when it can't tell.** Products whose price barely changed, or only moved during promotions, get "not enough data", not a made-up number.
- **Turns a range into plain advice:** hold, try a small rise, or run a price test. Advice needs enough lasting price changes to back it.
- **Forecasts the next 30 days** of demand and flags stock that will run short or sit too long.
- **Explains itself in plain English.** A language model may only restate numbers the statistics produced; anything else is thrown out for fixed wording.
- **Connects to Square** (optional): imports item-level sales, and changes a price in Square only after the owner approves that specific change.

## How it works

![Try a price: drag a slider and see likely units and money taken in, as ranges](docs/assets/showcase-try-a-price.png)

1. **Clean the data.** Sales are merged to one row per product per day. Bad dates and impossible values are rejected, not guessed.
2. **Find real price changes.** A change counts only if it lasted. Short promotions are not treated as regular price changes.
3. **Measure the reaction.** For each product, fit how log units sold move with log price. The slope is the elasticity.
4. **Check how sure we are.** Every estimate comes with a range. If there are too few days, prices or changes, the product gets no number.
5. **Apply guardrails.** Price floors when costs are known, small steps, and no advice outside prices the shop has actually charged.
6. **Recommend, and let the owner decide.** Nothing changes without the owner's approval.

<details>
<summary>The math, in one formula</summary>

For each product, Meridian fits

$$\ln(\text{units}_t) = a + \varepsilon \cdot \ln(\text{price}_t) + \text{noise}_t$$

$\varepsilon$ is the price elasticity. At $\varepsilon = -1.5$, a 10% price rise means roughly 15% fewer units sold.
Between 0 and −1, a rise brings in more money; beyond −1, it brings in less. The range comes from robust standard errors.

</details>

## Two estimators, and what each one does

| | In-browser / in-app estimator (this repo) | LAEE engine (private) |
| --- | --- | --- |
| Where it runs | `/showcase` in your browser; the app's server routes | Python functions in the same Vercel project, fetched at build time |
| Method | Per-product log-log regression with robust standard errors and a pooled estimate | Fixed-effects count model with clustered uncertainty, before-and-after studies of each lasting price change, a 1 to 7 evidence grade, research benchmarks kept separate from the shop's own data |
| Promotions | Not counted as price changes, but not removed from the fit | Optional promotion and discount columns |
| Source | Open, in `lib/stats/` | Private; described at contract level in [ARCHITECTURE.md](ARCHITECTURE.md) |

Both are observational: they read past sales, not a controlled experiment. The app shows the two reads side by side
and never swaps one for the other.

## Tech stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Supabase (Postgres, Auth, row-level security) ·
Python on Vercel Functions · Vitest · Hugging Face inference for wording only.

## Run locally

```bash
cp .env.example .env.local   # fill in your Supabase keys
npm install
npm run dev                  # http://localhost:3000, showcase at /showcase
npm test
```

Apply `supabase/migrations/` to your Supabase project first. The showcase needs no keys at all. Without the private
engine, the app still runs and shows its own estimates; the engine routes answer `503 engine_not_installed`.

## Limits

- Results describe how this shop's sales moved when its prices moved. They are not a randomized experiment, so
  seasonality, competitors and stock-outs can still play a part. That is why every number carries a range and an
  evidence check.
- Up to 25,000 product-days per upload.
- The showcase data is made up for demonstration.

## License

The code in this repository is [MIT licensed](LICENSE). The LAEE estimation engine is proprietary and is not
included in this repository.
