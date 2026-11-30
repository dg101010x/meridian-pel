# 04: Data audit and integration design

Agent 4 of 4 (data audit and integration design). Branch `data-expansion`, written 2026-11-18. This is a read-only audit; the only file written is this report.

**What was examined**
- The collection code in `research/data-collection/src/`: `collection/{schema,quality,pipeline}.py`, `open_data.py`, `rdata.py`, `olist.py` and `dominicks_categories.py`.
- The tests in `research/data-collection/tests/`.
- The removed `legacy/` tree at `280c7e9`: `benchmarks.json`, `elasticity_results.json`, `products.json`, `data_manifest.csv`, `validation_report.txt`, `build_elasticity_model.py`, `reference_datasets.py` and `data_loader.py`.
- An older clone at `~/Projects/price-elasticity-predictor/data/`, which holds 943 MB of earlier downloads, including UCI Online Retail II and Dominick's personal-care data.
- The files agent 1 is writing to `research/data-collection/data/`, spot-checked read-only.
- The app's engine contract in `lib/engine.ts`, `lib/data/intake.ts` and `lib/industries.ts`.

Every re-analysis in this report used scratch scripts outside the repo. Nothing was committed.

---

## 1. Findings ranked by severity

### Critical: these invalidate numbers or shipped behaviour

**C1. The legacy headline elasticity (−1.90, and the gift-category values from −1.1 to −2.5) comes mostly from the price schedule, not from demand.**
- The UCI Online Retail II wholesaler gives quantity-tier discounts. I re-checked this on the raw file in the old clone. Within the same SKU on the same day, where demand has no time to react, 36% of order lines sit in SKU-days with more than one price. Across those lines, the slope of log(qty) on log(price) is **−1.57**.
- Lines with no Customer ID (23% of lines, probably walk-in or retail sales) are priced at about **2.0×** the same SKU's price for identified customers.
- `build_elasticity_model.py` makes this worse:
  - It takes a quantity-weighted weekly mean price, so a week with one bulk order shows a low price and high quantity mechanically.
  - It has no time or seasonality effects, although the catalogue is Christmas-heavy.
  - Its standard errors are classical, not clustered: the reported SE is 0.007 on 4,334 SKUs.
- **These numbers must not become priors.** If this source is reused, it needs one of two treatments: restrict to a single customer segment and model the tier schedule, or treat the data as order-level demand with the tier as a known function.

**C2. Category values that are inflated by promotions.**
- The legacy manifest's quick Dominick's personal-care fits (shampoo −1.9, soap −1.7, toothbrush −1.5, toothpaste −3.0, grooming −1.8) have no promotion control.
- I refitted them on `dominicks_personal_care.csv` from the old clone, with UPC and week fixed effects:

  | Category | UPC + week FE | + promo_share | + promo + log(n_stores) |
  |---|---|---|---|
  | Grooming | −1.66 | −0.67 | −0.66 |
  | Shampoo | −1.89 | −0.83 | −0.74 |
  | Soap | −1.07 | **+0.04** | −1.46 |
  | Toothbrushes | −1.46 | −0.56 | −0.63 |
  | Toothpaste | −2.75 | −1.87 | −1.22 |

- Controlling for promotion roughly halves every value, and soap's estimate flips sign and is unstable. `promo_share` is itself endogenous, so the controlled values are diagnostics, not answers.
- The real fix is a store-level fit: store × UPC fixed effects, store × week effects, and the SALE flag at store level. See C3.
- The three Polish PriceIndices benchmarks have the same flaw ("promotions are not flagged"), and these are the ones outside or at the edge of the literature range (section 3).

**C3. The Dominick's loader collapses stores into a chain-level average, so it discards the identifying variation and adds composition bias.**
- `dominicks_categories.py` sums MOVE across stores and averages unit price weighted by units. Dominick's price variation is largely across stores and price zones, and the chain-level series mixes that in with how many stores sold the item that week (`n_stores` has a median of 23).
- The loader also drops `PROFIT`, which would give `unit_cost` directly as price × (1 − PROFIT/100). It is the only source we have with a real cost column.
- The loader drops zero-MOVE rows. That merges stock-outs with zero demand and truncates the low-sales, high-price weeks, which biases slow movers toward zero elasticity.
- Store-level output is roughly 0.2 to 1 GB per category uncompressed, so it must be partitioned parquet kept local.

**C4. Running the tests writes to the real repo.**
- `pipeline.run()` appends to `ROOT/data/collection.log`, where ROOT is the package root, whatever `out_dir` is. The test suite passes `tmp_path` but still writes to the repo.
- Confirmed: `research/data-collection/data/collection.log` now holds `source=jumia_api rows=…` fixture lines from a test run at 21:31Z.
- Agent 1's uncommitted `mkdir` patch makes this worse rather than better: the write used to crash when `data/` was missing and now always succeeds. The log should go to `out_dir.parent` or a parameter.

**C5. `open_data.py` did not import as committed.**
- It ran `from .data_loader import CSV_DIR, RAW_DIR, DatasetSpec`, but `data_loader.py` was never moved out of `legacy/`.
- Agent 1 has patched this in the working tree by defining the three names inline (uncommitted).
- The research README still tells people to run `python -m src.data_loader`, which no longer exists.

### High: the intake pipeline cannot take the data we have

**H1. `quality.validate` rejects every historical research panel.**
- `MAX_AGE_DAYS = 730` rejects anything older than two years, which covers Dominick's 1989–97, Olist 2016–18, UCI 2009–11, the cigarette panels and EIA.
- `PRICE_MIN_USD = 0.10` rejects prices quoted per unit of measure: Dominick's OJ is $0.02–0.06 per ounce.
- `bad_geo` rejects rows with no region, which covers national, online and chain-level series.
- The pipeline was built for live marketplace scraping (Jumia, POS feeds). Research panels need their own path or rules configured per source.

**H2. The exact-duplicate key leaves out store and location.**
- `EXACT_KEY = [country, merchant, product_sku, date, channel]`. Two stores of the same chain selling the same SKU on the same day are treated as duplicates, and only the first is kept.
- For the 83 Dominick's stores this throws away 98% of rows without any warning. Duplicates are also dropped rather than summed, and "first" means the oldest file, so later restatements are ignored.

**H3. The schema cannot tell a daily row from a weekly one.**
- The e-commerce adapter maps `units_sold_past_week` onto `units_sold` against a single `date`, and nothing records the period length.
- Once mixed with daily POS rows, a weekly row looks like seven times the demand. Fix this with `period_start` plus `period_days`, or with a `granularity` field.

**H4. FX conversion uses one static rate per currency and is not dated.**
- `add_usd_price` divides by a single number per currency. That is wrong for multi-year panels: BRL moved about 30% across Olist's 2016–18 window, and PLN and GBP moved too.
- Elasticity fits should stay in local currency with a local CPI deflator; USD is only needed for display. There is also no check that a supplied `price_usd` is consistent with `price_local / rate`.

**H5. Stock-outs are captured and then ignored.**
- `units_in_stock` is in the schema, but no rule reads it, and the schema has no stock-out or zero-sales flag.
- Censored demand (zero sales because the shelf was empty) then reads as a demand response, and the engine's `no_price_variation` and `insufficient_data` paths cannot tell the difference.

**H6. The same upstream data appears under several mirrors and would be counted more than once.**
- **Dominick's** appears as the bayesm OJ extract, bayesm `tuna` (the Dominick's store-week extract), the Kilts personal-care categories, and Monash `dominick` (profit only, no price).
- **Cigarettes:** Ecdat `Cigar`, Ecdat `Cigarette` and AER `CigarettesSW` overlap on the same states and years.
- **Orange juice:** `Ecdat::Orange` and `AER::FrozenJuice` are the same series at different frequencies.
- **Tuna:** `Ecdat::Tuna` is choice data, separate from bayesm tuna.
- With no `upstream_dataset` field, pooled category priors would treat these as independent evidence.

### Medium

| # | Where | Issue |
|---|---|---|
| M1 | `schema._feed` | Currency is detected with `k.startswith("price_") and len(k) == 9`, so `price_min`, `price_avg` or `price_old` would be read as currencies MIN, AVG and OLD. |
| M2 | `schema.adapter_for` | Any file name that isn't `pos_` or `feed_` falls through to the e-commerce adapter. A research source then fails every line as "unparseable" instead of failing loudly. Use an explicit registry keyed by source id. |
| M3 | `schema._iso2` | Checks for two letters, not membership of ISO 3166-1, so `UK` passes (the code is `GB`). `local_currency` gets no ISO 4217 check. Price and units get no positivity check (UCI returns are negative quantities). |
| M4 | `quality.dedupe` | Flags different SKUs priced within 5% of each other as near-duplicates. In grocery many SKUs share a price point, such as every flavour at $0.99, so this produces mass false positives. The loop is also O(n²) per group. A feed row with no units (−0.15) plus a near-duplicate flag (−0.10) scores 0.75 and is silently dropped. |
| M5 | `quality.enrich` | The outlier rule (more than 100× the category median) is pooled across SKUs, so it misses a single SKU's 20–50× promo spikes and flags fast movers instead. Outliers should be measured within the unit (a robust z-score on log units within the SKU). `PEAK_MONTHS` is hard-coded for electronics and fashion only. |
| M6 | `olist.py` | `product_id` is not unique to one seller: several sellers list the same product at different prices, so the weekly mean price mixes sellers. Freight is ignored. In agent 1's fresh panel, 79% of rows have units = 1. Only 3,162 of 32,729 products have 4 or more weeks with a price change. Prices are nominal BRL. |
| M7 | `open_data` EIA | The panel has 15,768 rows, not the documented ~3.7k, with 8,800 duplicate (year, state, sector) keys. The extra rows come from the `industry_sector_category` variants and US-total rows. Filter to "Total Electric Industry" and drop `US` before fitting. |
| M8 | Rdatasets `gt::pizzaplace` | Each name and size combination has exactly one price for the whole year. There is no price variation within a unit, despite what the docstring says, so it is useless for own-price elasticity. |
| M9 | FAOSTAT | Producer price against production is a supply relation, as the docstring says. Excluding it from demand priors has to be enforced by a field, not left to a comment. |
| M10 | Legacy manifest | `walmart_sales_weekly.csv` points at Kaggle's `competitive-data-science-predict-future-sales`, which is the 1C Russian dataset, not Walmart. `monash_dominicks` has profit only (no price or quantity) and can't be used for elasticity. |
| M11 | Benchmark SEs | `poland_sugar` is clustered on 11 products, and `natural_gas_states` uses classical SEs on 6 states. Cluster-robust SEs are unreliable with so few clusters, so the stated CIs are too narrow. |

### Low
- Some fetched row counts differ from the documented ones: FAOSTAT is 149,938 against the documented 151,277, and BLS is 213,671 against 213,297. A content hash and row count should be stored in the manifest so drift is visible.
- Dominick's `WEEK` is a relative number. Week 1 begins 1989-09-14, and the conversion is never applied.
- `rdata.py` decodes strings as latin-1 even when an `.rda` file declares UTF-8 (format 3), which can garble non-ASCII text.
- The BLS fetcher needs a contact email in the User-Agent and defaults to `opensource@example.com`. Use a real project address, never a personal one.

---

## 2. Source inventory

**Column key**
- **P×Q within-unit**: whether there is a price series and a matching quantity for the same unit over time.
- **Code**: where the loader lives now. `od` = `open_data.py`, `leg` = only in removed legacy code at `280c7e9`, `own` = its own module.

### Demand panels usable for elasticity

| Source | Code | P×Q within-unit | Unit of observation | Licence (as recorded) | Known issues |
|---|---|---|---|---|---|
| UCI Online Retail II | leg `data_loader` | Yes, but contaminated | Invoice line (UK gift wholesaler, 2009–11, GBP) | CC BY 4.0 | Quantity-tier and customer-mix pricing (C1), returns, no categories (keyword rules) |
| Dominick's OJ (`bayesm::orangeJuice`) | od | Yes | Store × brand × week, 83 stores, 1989–94 | GPL ≥2 (package); upstream Kilts | `logmove` is already logged; price per ounce; has deal, feat and profit; cross prices for all 11 brands |
| Dominick's personal care (Kilts movement files) | own `dominicks_categories` | Yes | Store × UPC × week in the source, collapsed to chain × UPC × week | **Kilts Center terms, academic research use** | C2, C3; relative weeks; SALE flag |
| bayesm `tuna` | od | Yes (wide, 7 brands) | Chain × week (338 weeks; Dominick's) | GPL / Kilts upstream | Needs melting to long; small |
| bayesm `cheese` | od | Yes | Retailer × week (88 retailers, IRI) | GPL | Display share only; no product id |
| Olist | own `olist` | Thin | Product × purchase week (BRL, 2016–18) | **CC BY-NC-SA 4.0** | M6; non-commercial |
| PriceIndices sugar, coffee, milk | leg `reference_datasets` | Yes | Outlet × product × day (Poland) | GPL-3 | Promotions not flagged; few clusters |
| Zenodo dataRSM (Poland) | leg | Yes | Outlet × product × month | CC BY 4.0 | 4 outlets, 13 months |
| Mendeley Indonesian pharmacy | leg | Yes | Sale line, to product × month | CC BY 4.0 | Price = cost × 1.375, so price moves only with supplier cost |
| `causaldata::avocado` | leg | Yes | Week (California aggregate) | MIT (upstream Hass Avocado Board) | One series; serial correlation |
| Ecdat Cigar, Cigarette; AER CigarettesSW | od + leg | Yes | State × year | GPL | Overlap (H6); packs sold, not packs smoked |
| AER OECDGas, USGasG, NaturalGas, CartelStability, Journals, RecreationDemand; Ecdat Icecream; wooldridge fish, smoke, airfare | od + leg | Yes (aggregate) | Country, state, route or individual × year/week | GPL | Not retail SKUs; useful as known-answer tests, not as priors |
| EIA state electricity | od | Yes | State × sector × year | US public domain | M7 |

### Not usable as an own-price demand panel

| Source | Code | Unit of observation | Licence (as recorded) | Why it doesn't qualify |
|---|---|---|---|---|
| Brand choice: Ecdat Ketchup, Catsup, Tuna, Yogurt, Cracker; bayesm margarine | od | Household purchase occasion | GPL | Choice, not quantity. Needs logit; measures brand switching. |
| Monash Dominick's (Zenodo 4654802) | leg | Anonymous series × relative week | CC BY 4.0 (archive); Kilts upstream | Profit only |
| FAOSTAT producer price × production | od | Country × commodity × year | FAO open data (check current terms: CC BY 4.0, previously CC BY-NC-SA 3.0 IGO) | Supply relation (M9) |
| BLS Average Price | od | Item × area × month | US public domain | No quantity: use as a deflator only |
| USDA ERS elasticity compilation | leg | Published estimate | US public domain | Already elasticities: useful for priors (section 5) |
| E-FooD (Harvard Dataverse) | leg (manual) | Country × product estimate | Dataverse terms + guestbook (verify) | Already elasticities; gated by a guestbook form |
| Kaggle retail sets (4) | leg (manual) | Varies | Per-dataset, unknown | Need a Kaggle login. Licences unverified, so do not use until checked. |
| gt pizzaplace, ggplot2 diamonds, Ecdat Computers | od | Order line or model | MIT / GPL | No price variation within a unit (M8), or hedonic |
| tsibbledata `vic_elec`, `aus_retail`; Ecdat BudgetFood, Tobacco, Clothing; plm Produc; AER DutchAdvert | od | Various | GPL | No usable own-price |

Agent 1's fresh downloads in `research/data-collection/data/csv` match the families above. Spot-checks: OJ has 106,139 × 19, cheese 5,555 × 4, tuna 338 × 30, Olist 78,940 rows, and EIA, FAOSTAT and BLS are present. The old clone `~/Projects/price-elasticity-predictor/data/` additionally holds UCI (95 MB), Monash (293 MB), `dominicks_personal_care.csv`, the Kilts zips, and the 12 "collected" legacy benchmark CSVs. Those could be reused instead of re-downloaded.

---

## 3. Fitness for elasticity: legacy benchmark outputs

Reference ranges: about −0.5 to −3 for grocery at product level, and about −2.5 as the mean brand-level value in meta-analysis (Bijmolt et al. 2005). Category-level staples are about −0.3 to −1.

| id | Estimate (95% CI) | Method | Verdict |
|---|---|---|---|
| poland_sugar | **−3.58** (−4.78, −2.38) | Within, monthly | **Suspicious.** A staple, but more elastic than a branded product. Promotions not flagged; 11 clusters. Do not use as a prior. |
| dominicks_oj | −3.16 (−3.25, −3.06) | Within, deal and feat controlled | Plausible for brand level; matches published bayesm fits. It is brand level, not category level (category OJ is about −0.7 to −1.0), so it must be labelled that way. |
| poland_milk_daily | **−2.98** (−3.90, −2.06) | Within, monthly | **Suspicious.** Milk at category level is about −0.3 to −0.9. Product level is plausible only with switching; promotions not flagged. |
| poland_coffee | −1.38 | Within | Plausible. |
| poland_rice_sugar_milk | −1.37 | Within | Plausible, but has the same sugar and milk products as above with a different answer. Promotion problem. |
| cigarettes_stock_watson (IV) | −1.20 | 2SLS | Matches the textbook replication. More elastic than smoking studies (about −0.4) because it counts packs sold across borders. Fine as a known-answer test, not as a retail prior. |
| cigarettes_state_panel | −1.02 | Two-way FE | Same caveat. |
| avocados_california | −0.90 | OLS + trend | Plausible; the CI is too narrow (serial correlation). |
| rail_freight_cartel (IV) | −0.87 | 2SLS | Matches Porter (1983). Good known-answer test. |
| fulton_fish (IV) | −0.81 | 2SLS | Close to Graddy's value of about −1; first-stage F of 14.6 is borderline. Good test. |
| ice_cream | −0.63, **CI crosses 0** | OLS, n=30 | Not informative. Exclude. |
| economics_journals | −0.53 | OLS cross-section | Textbook; not retail. |
| recreation_trips | −0.50 | OLS, truncated | Biased toward zero (noted). |
| indonesia_pharmacy | −0.43 | Within | Plausible for pharmacy; R² of 0.006. |
| natural_gas_states | −0.21 | FE, 6 states | Plausible short run; SE optimistic. |
| gasoline_oecd | −0.19, **CI crosses 0** | FE | Plausible sign and size; per-car quantity. |
| us_gasoline_market | −0.11 | OLS | Plausible short run. |
| individual_smoking | −0.09, **CI (−1.39, +1.22)** | OLS | Uninformative. Exclude. |
| Brand choice (ketchup, catsup, tuna, yogurt, crackers) | −3.31, −3.24, −3.24, −2.17, −1.72 | Conditional logit | Plausible brand-switching values, but they must not be pooled with volume elasticities. |
| UCI overall and 11 gift categories | −1.90; −1.11 to −2.47 | Within SKU, no time FE | **Do not use.** See C1. Magnitudes look plausible, but the mechanism is the price schedule, so plausibility here is false comfort. |
| Dominick's personal care, quick fits | −1.5 to −3.0 | UPC FE, no promotion control | **Inflated.** See C2; controlled values run from about −0.6 to −1.9. |

No benchmark has the wrong sign. The problems are the direction of the biases (unflagged promotions and tier pricing both push estimates more negative) and mixing measurement levels: brand against category, choice against volume, retail against tax-driven state aggregates.

---

## 4. Schema gaps against what the app and engine need

The engine receives only `product_id, date, price, units` (`lib/engine.ts toObservations`) plus context fields: `industry`, `country_code`, `competition_scope` and `price_point`. The research panel needs more than that so it can produce priors keyed by that context.

| Needed field | In `Observation`? | Gap or fix |
|---|---|---|
| product_id | `product_sku` (str) | Needs to be stable and namespaced: `source:upc`. Add `upstream_product_id`, `brand` and `pack_size` + `uom` (oz, kg, ct). |
| date | `date` | Add `period_start` + `period_days` (H3). Convert Dominick's relative weeks. |
| price | `price_local` / `price_usd` | Add `price_basis` (shelf, average paid, list, producer) and `price_per_uom`. Keep local currency; add `cpi_deflator` per period and country rather than a static FX rate (H4). |
| units | `units_sold` | Add `units_basis` (count, kg, oz, packs per capita, MWh, tonnes) and `units_is_log` (OJ). Allow 0 explicitly; record returns separately. |
| unit_cost | **missing** | Add it, with `cost_basis` (wholesale, derived from margin). Dominick's PROFIT gives it (C3). |
| promo_flag | **missing** | Add as a nullable bool, and add `promo_share`, `display` and `feature`. Null means unknown, which is not the same as false. |
| discount_pct / list price | **missing** | Add `list_price` and `discount_pct`, nullable. |
| store / location | `region`, `merchant` | Add `store_id`, kept separate from `merchant` (chain) and `region`. Include it in the duplicate key (H2). |
| category | `category` (free text) | Add `category_raw` + `category_canonical` (a fixed taxonomy) + `industry_id` (the app's `INDUSTRIES` ids). |
| currency | `local_currency` | Add an ISO 4217 check (M3). |
| source | `source` | Add `source_id` (a manifest key) + `upstream_dataset` (H6) + `loader_version` (git sha). |
| licence | **missing** | Store per source in the manifest and join on `source_id`. Do not copy it onto every row. |
| stock-out | `units_in_stock` (unused) | Add `stockout_flag` as nullable, and a `zero_sales` reason. |
| relation type | **missing** | Add `relation`: `demand`, `supply` or `choice` (M9). Priors may use only `demand`. |
| channel | `channel` | Keep. Map it to `competition_scope` for priors. |

---

## 5. Integration design (design only, nothing built)

### 5.1 Layout

```
research/data-collection/
  manifest/sources.yaml          # committed: one entry per source (5.2)
  manifest/categories.yaml       # committed: raw category to canonical to industry_id
  src/sources/<source_id>.py     # one loader per source, explicit registry, no filename guessing
  data/                          # git-ignored, local only
    raw/<source_id>/<retrieved_at>/...     # untouched downloads + sha256
    panel/source_id=<id>/year=<yyyy>/part-*.parquet   # canonical panel (5.3)
    choice/source_id=<id>/...              # purchase-occasion data, separate table
    estimates/literature.parquet           # USDA ERS, E-FooD, published values
    fits/<run_id>/fits.parquet             # one row per (source, unit set, spec) estimate
  priors/                        # committed only after the redistribution check (5.5)
```

### 5.2 Manifest (`sources.yaml`, small, committed)

Each entry has:
- `source_id`
- `title`
- `upstream_dataset` (for example `dominicks`, used to dedupe mirrors)
- `url`
- `retrieved_at`
- `sha256` and `rows` for each raw file
- `loader` and `loader_sha`
- `licence_spdx`
- `licence_url`
- `attribution`
- `commercial_use` (`yes`, `no` or `unclear`)
- `redistribution_class` (A, B or C, defined below)
- `relation` (`demand`, `supply` or `choice`)
- `unit_of_observation`
- `granularity`
- `date_range`
- `geography`
- `currency`
- `promo_observed` (bool)
- `cost_observed` (bool)
- `known_issues` (a list, seeded from section 1)
- `prior_eligible` (bool, with a reason)

A CI test fails when a parquet partition exists with no manifest entry, or when a source of class C feeds anything under `priors/`.

### 5.3 Canonical panel (parquet, one row per unit × location × period)

**Required columns**
- `source_id`, `upstream_dataset`
- `product_id`, `store_id` (nullable), `region`, `country` (ISO2)
- `period_start`, `period_days`
- `price`, `currency`, `price_basis`
- `units`, `units_basis`
- `relation`

**Optional columns**
- `brand`, `pack_size`, `uom`
- `unit_cost`, `cost_basis`
- `list_price`, `discount_pct`, `promo_flag`, `promo_share`, `display`, `feature`
- `stockout_flag`
- `category_raw`, `category_canonical`, `industry_id`, `channel`
- `cpi_deflator`

**QA columns**
- `qa_flags` (a list: `price_outlier_within_unit`, `qty_spike_within_unit`, `possible_stockout`, `tier_pricing_suspected`, …)

**Rules**
- Price is per unit sold, in local nominal currency. The deflator sits next to it and is never applied in place.
- One row is one unit × location × period. The loader aggregates sub-period lines by summing units and taking a revenue-weighted price. Where a source has tier pricing, the loader must split rows by customer segment, not average across segments (C1).
- Duplicates are detected on `(source_id, product_id, store_id, period_start, period_days)` and summed, never dropped. Restatements are handled by `retrieved_at`, and the latest one wins.

**Quality rules for this path** (replacing H1 for research data)
- Configured per source: no age limit.
- Price must be above 0 within the source's own unit of measure, with no USD floor.
- Outliers are measured within the unit: |robust z| > 5 on log units or log price is flagged, not dropped.
- `qty == 0` is kept with a reason. A stock-out is inferred when stock is 0, or when units are 0 against a high rolling mean at an unchanged price.

The existing `collection/` pipeline stays as is, for live feeds. Its output maps onto the same panel columns through one adapter.

### 5.4 Licence and redistribution table

**Classes**
- **A**: raw data may go in the public repo. None needs to, though, and none should for size reasons.
- **B**: small derived numbers only (coefficients, SEs, n), with attribution. Raw data stays local.
- **C**: local or private only. No derived numbers go into the public repo or into production priors without the licensor's permission or legal review.

| Source | Licence | Commercial use | Class | Public repo | Production priors |
|---|---|---|---|---|---|
| EIA, BLS, USDA ERS | US federal public domain | Yes | A | Derived numbers yes; raw not needed | Yes (EIA and BLS aren't retail priors; USDA is) |
| UCI Online Retail II | CC BY 4.0 | Yes, with attribution | B | Derived numbers, attributed | Licence allows it, but blocked by C1 until refitted |
| Zenodo dataRSM; Mendeley pharmacy | CC BY 4.0 | Yes, with attribution | B | Derived numbers | Yes, after a promotion review |
| causaldata avocado | MIT (upstream HAB data) | Yes | B | Derived numbers | Yes |
| FAOSTAT | FAO terms (check current version) | Check | B | Derived numbers | No (supply relation) |
| Rdatasets / CRAN: Ecdat, AER, wooldridge, bayesm, PriceIndices | Package licence GPL-2/3. The data may carry upstream terms (Dominick's, IRI, journal replication files). | Unclear for the underlying data | B | Coefficients only, cited. Do not vendor CSVs: GPL would attach to the repo, and upstream terms are unclear. | Retail ones (OJ, cheese, tuna, Polish) yes with citation. Policy and transport ones are known-answer tests only. |
| bayesm OJ, tuna (Dominick's extracts) | GPL package; Kilts upstream | Unclear | B (cautious) | Coefficients, cited to Kilts + bayesm | Acceptable with citation; flag in the manifest |
| Dominick's Kilts movement files (personal care, any further categories) | Kilts Center terms (academic research; citation required) | **Treat as no** | **C** | No raw data. Coefficients only in a research write-up, never in `priors/`. | **No**, unless Kilts confirms |
| Monash Dominick's | CC BY 4.0 archive; Kilts upstream | Treat as no | C | No | No (and no price anyway) |
| Olist | CC BY-NC-SA 4.0 | **No** | **C** | No | **No.** Non-commercial; ShareAlike may also apply to derived material. |
| Kaggle sets | Per dataset, unverified | Unknown | C until checked | No | No |
| E-FooD Dataverse | Dataverse terms + guestbook | Check | C until checked | No | After verification |
| Nielsen / IRI academic (if ever obtained) | Kilts/NielsenIQ DUA, research only, no redistribution, disclosure review | **No** | **C (private)** | Never, not even aggregates without disclosure review | **Never** |

The app has paying-customer features (Square sync, a private engine), so it should be treated as commercial use. The existing legacy `benchmarks.json` statement, "no source data committed, only fitted coefficients", is the right model for class B.

### 5.5 Exporting category priors for the engine

1. **Fit.** Run each prior-eligible source through one shared estimator spec. For volume panels:
   - log(units) on log(price),
   - unit × location fixed effects plus period (or location × period) effects,
   - promotion controls when `promo_observed` is set,
   - SEs clustered on the unit,
   - IV where the manifest names an instrument.

   Write the results to `fits.parquet`, one row per fit, with these fields: `source_id`, `upstream_dataset`, `category_canonical`, `level` (`brand` or `category`), `relation`, `estimate`, `se`, `n_obs`, `n_units`, `n_clusters`, `promo_controlled`, `identification` (`descriptive` or `iv` / `experiment`) and `spec_hash`.

2. **Gate.** Drop a fit if any of the following holds:
   - its CI crosses 0,
   - `n_clusters < 20`,
   - its relation is not `demand`,
   - it is choice-level,
   - it has `known_issues` marked blocking (UCI C1),
   - its `redistribution_class` is C.

   Keep only one fit per `upstream_dataset` and category (H6).

3. **Pool.** For each `(industry_id, category_canonical)`, pool with random effects (DerSimonian–Laird or REML) to get a mean, a between-source τ and a predictive SD. Descriptive fits without promotion controls get their SE inflated, or a shift toward 0 (for example ×0.7) as a stated, versioned adjustment. Brand-level fits are either excluded from category priors or carried as a separate `level: brand` prior. Use USDA ERS / E-FooD literature values as a second evidence stream, with their own weight.

4. **Export.** Write `priors/category_priors.v<N>.json`, small and committed (class A/B content only):
   ```json
   {
     "version": 3, "generated_at": "...", "code_sha": "...", "spec_hash": "...",
     "priors": [{
       "industry_id": "grocery", "category": "dairy", "competition_scope": null,
       "level": "category", "mean": -0.8, "predictive_sd": 0.45, "tau": 0.3,
       "n_sources": 4, "identification_mix": {"descriptive": 3, "iv": 1},
       "sources": [{"source_id": "zenodo_rsm", "estimate": -1.37, "se": 0.32,
                    "weight": 0.21, "licence": "CC-BY-4.0", "citation": "..."}],
       "caveats": ["promotions unobserved in 2 of 4 sources"]
     }]
   }
   ```
   Keys use the app's `INDUSTRIES` ids (`lib/industries.ts`). Industries with no eligible evidence are omitted rather than filled with a default, so the engine returns `prior_only: null`.

5. **Ship.** The engine is private and pinned through `engine.version` and `scripts/fetch-engine.mjs`. Priors should be pinned the same way: the engine repo vendors a specific `category_priors.vN.json` by hash, and the engine's `model_version` reports the priors version, so stored results can be traced back to it.

   The public repo gets the JSON plus a generated table on the methodology page. Each source carries its citation, which satisfies the CC BY and GPL attribution requirements.

6. **Known-answer tests.** These run in CI against `fits.parquet`:
   - Porter rail freight IV ≈ −0.87
   - Graddy fish IV ≈ −0.8 to −1.1
   - Stock–Watson cigarettes IV ≈ −1.2
   - bayesm OJ ≈ −3.1

   These are the GPL "policy" datasets. Their role is to keep the estimator honest, not to act as priors.

### 5.6 Suggested order of work

1. Fix C4 and C5. Commit a working `open_data.py` and an explicit source registry.
2. Write `sources.yaml` from the tables above.
3. Rewrite the Dominick's loader at store level with PROFIT, the SALE flag and zero rows kept (local, class C).
4. Add the panel writer and the per-source QA path.
5. Rebuild `fits.parquet` with promotion controls.
6. Pool, gate and export priors v1 from class A/B demand sources only.
7. Retire the UCI and Dominick's personal-care numbers from anything user-facing.
