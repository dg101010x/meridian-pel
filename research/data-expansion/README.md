# Data expansion: what we have, what to add, and how it improves the model

Four parallel workstreams (November 2026):

| File | What it covers |
| --- | --- |
| [01-scan-results.md](01-scan-results.md) | Re-running the open-data collectors: what downloaded, what is usable |
| [02-new-sources.md](02-new-sources.md) | 23 transaction datasets and 14 secondary-signal sources, ranked |
| [03-model-strategy-public.md](03-model-strategy-public.md) | How more data improves the estimates, and how to prove it |
| [04-audit-and-integration.md](04-audit-and-integration.md) | Data-quality audit, licences, and a design for one clean panel format |
| [05-fits.md](05-fits.md) | Shared estimator, known-answer tests, and the first retail fits |

Raw and processed data never enter this repository. It stays under `research/data-collection/data/`, which is git-ignored.

## Where we stand

- **Collected locally:** 579 MB, covering 35 open sources (793k rows) plus Olist, UCI Online Retail II and the Dominick's files.
- **Usable for elasticity** (each unit's own price series, with matching quantity):
  - Dominick's personal care and orange juice
  - UCI Online Retail II
  - Indonesian pharmacy data
  - Polish milk, coffee and sugar
  - About 1.3k Olist products
  - A handful of classic econometrics panels
- **Not usable as demand data:** FAOSTAT (supply side), BLS (prices only), and the discrete-choice sets.

## The three biggest findings

1. **The biggest gain is better Square fields, not more outside data.** A shop with under eight weeks of history barely moves the estimate on its own data. Two fixes help most:
   - Sending the posted price, discounts, category, stock-outs and unit cost, rather than average revenue per unit.
   - Adding calendar controls.

   In simulation, using average revenue per unit pulls a true elasticity of −1.50 to about −0.92.
2. **Some numbers we had planned to reuse are biased.**
   - **UCI wholesale:** the old headline (−1.9) mostly reflects bulk-discount pricing, not demand.
   - **Dominick's personal care:** these elasticities roughly halve once promotions are controlled for.

   Neither can become a prior until it is re-estimated with the right controls.
3. **Outside panels are almost all grocery; Square sellers are mostly cafes, restaurants and services.**
   - **Grocery-like items:** panel data can give a category prior.
   - **Everything else:** pooling across pilot shops is the realistic path.

   No public dataset of real US cafe sales with price changes exists.

## Licences decide what can be used in the product

- **Usable for cited coefficients only, never redistributed:** public-domain, CC0 and CC BY data, for example Iowa Liquor Sales, USDA ERS and BLS.
- **Kept local and out of product priors until permission is confirmed:**
  - Kilts Dominick's: "academic research purposes only".
  - Olist: non-commercial.
  - Nielsen/IRI: academic only.

## Recommended order of work

1. **Test bench first.**
   - A known-truth simulation study (ADEMP design).
   - "Thin-slice" tests: cut eight-week windows from long panels and score them against the full history.

   This is what proves any later change helps.
2. **Fix the collector's limits on historical data.** It currently rejects:
   - data older than two years
   - prices under $0.10
   - rows with no region

   It also drops store as a key, which would lose about 98% of the Dominick's rows. Add these fields to the schema: unit cost, promo, discount, store, period length, licence and upstream source.
3. **Re-estimate the panels with promotion and store controls.** Then publish per-category priors with a licence tag and extra variance for the gap between supermarkets and small shops.
4. **Add the best new sources:**
   - **dunnhumby Breakfast at the Frat:** base vs shelf price, plus display and feature flags.
   - **Iowa Liquor Sales:** CC0, real small US stores.
   - **Andreyeva 2010 and USDA ERS:** published food elasticities, used as priors.
   - **French bakery and coffee-vending POS data:** benchmark sets shaped like a single shop's export.
   - **M5 (Walmart):** a large US panel with weekly price changes.
5. **Later:** partial pooling across pilot shops once there are about 10 US shops per industry.

## Progress

- **2026-11-19:** step 1 and 2 of the integration order (04, section 5.6) are done. `research/data-collection/manifest/sources.yaml` covers 52 sources with hashes and row counts, `src/sources/` is the explicit loader registry, and `tests/test_manifest.py` enforces the prior gate (no class C, no non-demand source, no blocking issue).
- **2026-11-19:** steps 3 and 4 are done. `src/panel.py` is the canonical panel (schema, summed duplicates, within-unit QA flags, year-partitioned parquet). `src/sources/dominicks_store.py` rebuilds Dominick's personal care at store level: 27.9M UPC x store x week rows with unit cost from PROFIT, the SALE code, and zero-sales weeks kept with a carried price. It stays local (class C).
- **2026-11-20:** step 5 is done. `src/estimate.py` (fixed effects, OLS/2SLS, clustered SEs) reproduces all four known answers: Porter −0.87, Graddy −0.82, Stock–Watson −1.28, OJ −3.10. `python -m src.fits` writes 17 fits to `fits.parquet`. See [05-fits.md](05-fits.md).
- **2026-11-30:** groundwork for new sources. `src/sources/_fetch.py` is the shared fetcher, `python -m src.sources new <id>` scaffolds a loader and a manifest stub (class C, blocked until the licence is read), and `data-collection/ADDING_A_SOURCE.md` has the checklist.
- **2026-12-01:** first new source through that path: `brazil_supermarkets_parana` (Mendeley 48xv8626yv, CC BY 4.0), 4.21M EAN x store x day rows from two supermarkets in Parana, 2019–2024, with price, units, promo and cost. 2.64M rows have sales; the rest are filled days marked `price_imputed`. Not yet fitted, so not prior-eligible.

## Open items

- **Kilts licence:** waiting on the Kilts Center's answer about Dominick's (in-product use).
- **Need an account or sign-up:** Kaggle (API key), E-FooD (sign-up form), the remaining 24 Dominick's categories (deferred after a stalled download).
- **Unverified:** some Kaggle licences and three meta-analysis averages that were quoted from memory, all marked in [02-new-sources.md](02-new-sources.md).
