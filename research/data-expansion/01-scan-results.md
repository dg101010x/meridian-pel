# 01 · Data scan results (agent 1: re-run existing collectors)

Run on 2026-11-18 from `research/data-collection` with a venv at `.venv` (Python 3.9.6, pandas 2.3.3,
numpy 2.0.2, requests 2.32.5, pyarrow 21.0.0, pydantic 2.13.5, openpyxl 3.1.5, pytest 8.4.2).
Everything lands under `research/data-collection/data/`, which is fully git-ignored (79 of 79 files pass
`git check-ignore`).

## Tests

`python -m pytest tests -q`:

- **Before the fix: 10 failed, 2 passed.** Every pipeline test failed with
  `FileNotFoundError: [Errno 2] No such file or directory: '.../research/data-collection/data/collection.log'`
  (`src/collection/pipeline.py:87`). The removed `src/data_loader.py` used to create `data/` when it was
  imported. After the move to `research/` nothing creates it.
- The tests also appended fixture rows (`source=jumia_api ...`) to the real `data/collection.log`.
- **After the fix: 12 passed, 1 warning** (a numpy `nanmean` RuntimeWarning in a fixture with an empty
  slice; harmless). The tests now write their log to `tmp_path`. The real log held only fixture rows, so it
  was deleted.

## Results by source

"P+Q within unit" asks whether the same unit (product, store, state and so on) is observed repeatedly with
its own price and a matching quantity. That is the key question for elasticity.

| # | Source / file | Status | Rows | Units of observation | Date range | P+Q within unit? | Path (under `data/`) | Size |
|---|---|---|---|---|---|---|---|---|
| 1 | **UCI Online Retail II** (legacy `data_loader.download_online_retail_ii`, run from git history) | ok | 1,067,371 | 5,305 SKUs (StockCode), 5,942 customers, UK online gift retailer | 2009-12-01 to 2011-12-09 | **Yes**. Transactions with unit Price and Quantity; aggregate to SKU x week | `csv/scanner_data.csv` (+ raw zip/xlsx) | 94.9 MB (+91 MB raw) |
| 2 | **Dominick's personal care** (`src.dominicks_categories`: shampoo, soap, toothbrush, toothpaste, grooming) | ok | 511,461 | 5,735 UPCs x week, chain-level (from store x UPC x week) | weeks 1-399 (~1989-1997) | **Yes**. units, avg_price, promo_share, n_stores | `csv/dominicks_personal_care.csv` | 34.1 MB (+174 MB raw zips) |
| 3 | **Dominick's OJ** (bayesm `orangeJuice$yx`) | ok | 106,139 | 83 stores x 11 brands | weeks 40-160 | **Yes**. logmove + own and cross prices price1..11, deal, feat | `csv/dominicks_orange_juice.csv` | 17.3 MB |
| 4 | **Olist Brazil e-commerce** (`src.olist`) | ok | 78,940 | 32,729 products x week (only 1,278 have 8 or more weeks and 2 or more distinct prices) | 2016-08-29 to 2018-09-03 | **Yes, but thin**. units, avg/min/max price BRL; most products sell once | `csv/olist_orders_panel.csv` | 7.1 MB (+~35 MB raw) |
| 5 | **Indonesia pharmacy** (copied from earlier clone, collector not on this branch) | ok (copied) | 399,738 | 2,043 drug codes (KD_OBAT), prescription line items | 2015-01-01 to 2015-12-31 | **Yes**. QTY, HJ (sell price), HNA (cost) per line | `csv/collected/indonesia_pharmacy.csv` | 26.2 MB |
| 6 | **Poland milk, daily** (copied) | ok (copied) | 139,600 | 106 products (codeIN) x 232 outlets | 2020-12-01 to 2022-02-01 | **Yes**. prices, quantities | `csv/collected/poland_milk_daily.csv` | 14.6 MB |
| 7 | **Poland coffee** (copied) | ok (copied) | 42,561 | 79 products x 20 outlets | 2017-12 to 2020-11 | **Yes** | `csv/collected/poland_coffee.csv` | 2.0 MB |
| 8 | **Poland RSM** (copied) | ok (copied) | 8,090 | 138 EANs x 4 retailers | 2024-12-21 to 2026-01-21 | **Yes** | `csv/collected/poland_rsm.csv` | 0.9 MB |
| 9 | **Poland sugar** (copied) | ok (copied) | 7,666 | 11 products x 20 outlets | 2017-12 to 2020-11 | **Yes** | `csv/collected/poland_sugar.csv` | 0.3 MB |
| 10 | **EIA state electricity** (`open_data`) | ok | 15,768 | 52 states x 5 sectors (+ category) | 1990-2020 | **Yes**. cents/kWh vs MWh, annual | `csv/eia_electricity_panel.csv` | 0.9 MB |
| 11 | **FAOSTAT producer price x production** (`open_data`) | ok | 149,938 | 177 countries x 187 commodities | 1991-2024 | Yes, but **supply-side** (producer price vs output), not demand | `csv/faostat_commodity_panel.csv` | 8.6 MB (+45.6 MB raw zips) |
| 12 | **BLS average prices** (`open_data`) | ok | 213,671 | 116 items x 65 areas | 1995-2026 (monthly) | **No**. Price only | `csv/bls_average_prices.csv` | 19.6 MB |
| 13 | bayesm cheese | ok | 5,555 | 88 retailers x week | n/a (weekly) | **Yes**. VOLUME, PRICE, DISP | `csv/cheese.csv` | 0.25 MB |
| 14 | bayesm tuna store-weeks | ok | 338 | 7 brands (wide) x week | weeks 1-398 | **Yes**. MOVE1-7, LPRICE1-7 (needs melt) | `csv/tuna_store_weeks.csv` | 0.09 MB |
| 15 | bayesm Dominick's store demographics | ok | 83 | stores | n/a | No (covariates for #3) | `csv/dominicks_store_demographics.csv` | 0.02 MB |
| 16 | bayesm margarine choice + demographics | ok | 4,470 + 516 | purchase occasions / households | n/a | No. Discrete choice, prices of all options | `csv/margarine_*.csv` | 0.29 MB |
| 17 | bayesm Scotch | ok | 2,218 | households | n/a | No. Brand indicators only | `csv/scotch_brand_choice.csv` | 0.09 MB |
| 18 | Rdatasets Ecdat::Cigar | ok | 1,380 | 46 states | 1963-1992 | **Yes**. price, sales per capita | `csv/reference/ecdat_cigar.csv` | 0.07 MB |
| 19 | Rdatasets Ecdat::Cigarette | ok | 528 | 48 states | 1985-1995 | **Yes**. avgprs, packpc, tax instrument | `csv/reference/ecdat_cigarette.csv` | 0.05 MB |
| 20 | Rdatasets AER::CigarettesSW | ok | 96 | 48 states | 1985, 1995 | Yes (2 periods) | `csv/reference/aer_cigarettessw.csv` | 0.01 MB |
| 21 | Rdatasets wooldridge::airfare | ok | 4,596 | 1,149 routes | 1997-2000 | **Yes**. fare, passen | `csv/reference/wooldridge_airfare.csv` | 0.63 MB |
| 22 | Rdatasets gt::pizzaplace | ok | 49,574 | 32 pizzas x 5 sizes (order lines) | 2015 | Weak. Order lines with price; prices barely move within SKU | `csv/reference/gt_pizzaplace.csv` | 2.9 MB |
| 23 | Rdatasets AER::Journals | ok | 180 | journals | cross-section | No (cross-section only) | `csv/reference/aer_journals.csv` | 0.01 MB |
| 24 | Rdatasets Ecdat::Orange, AER::FrozenJuice | ok | 642 / 612 | one series | weekly / monthly | No quantity (price + weather) | `csv/reference/ecdat_orange.csv`, `aer_frozenjuice.csv` | 0.02 MB |
| 25 | Rdatasets Tuna/Ketchup/Cracker/Catsup/Yogurt | ok | 13,705 / 4,956 / 3,292 / 2,798 / 2,412 | purchase occasions | n/a | No. Discrete choice (aggregate to shares first) | `csv/reference/ecdat_*.csv` | ~1.2 MB |
| 26 | Rdatasets BudgetFood, Tobacco | ok | 23,972 / 2,724 | households | cross-section | No. Budget shares (income elasticity) | `csv/reference/ecdat_budgetfood.csv`, `ecdat_tobacco.csv` | 1.0 MB |
| 27 | Rdatasets Computers, diamonds, Clothing, Fishing, Train, Mode, DutchAdvert, Produc, vic_elec, aus_retail | ok | 400 to 64,532 each | various | various | No (hedonic, choice, load-only or turnover-only) | `csv/reference/*.csv` | ~11 MB |
| 28 | Small "collected" teaching sets: avocados_california, gasoline_oecd, natural_gas_states, us_gasoline_market, ice_cream, rail_freight_cartel, recreation_trips (copied) | ok (copied) | 30 to 659 each | various | various | avocados (169 weeks), gasoline_oecd (18 countries x 19 years) and natural_gas_states (6 states x 23 years) are small genuine P+Q series; the rest are aggregate | `csv/collected/*.csv` | 0.07 MB |
| 29 | Wooldridge fish / smoke, USDA elasticity table (legacy, copied) | ok (copied) | 97 / 807 / 14,173 | days / individuals / published estimates | various | fish: yes (97 days); smoke: cross-section; USDA: published elasticities (priors, not data) | `csv/fish_prices.csv`, `smoking_prices.csv`, `usda_elasticities.csv` | 8.7 MB |
| 30 | Monash Dominick's (Zenodo, legacy) | **skipped** | (~293 MB CSV in old clone) | | | No. Sales-only series, no price | not copied | 0 |
| 31 | Kaggle, Kilts full Dominick's archive (other 24 categories), Harvard E-FooD | **skipped** | | | | | Kaggle needs an API key; E-FooD needs a guestbook form. The other Kilts categories are no-auth, but the first live fetch stalled (see errors), so they were left for a later run | 0 |

`open_data` summary line: `35/35 downloaded, 793,503 rows total` in 18 s.

## Disk used

- `research/data-collection/data/`: **579 MB** (247 MB `csv/`, 332 MB `raw_downloads/`).
- `.venv`: about 250 MB.
- Network downloads this run: about 200 MB (open_data about 75 MB, Olist about 35 MB, UCI 45.6 MB, plus
  43 MB of a stalled Dominick's zip that was deleted). The rest was copied locally from
  `~/Projects/price-elasticity-predictor/data`. Far under the 4 GB cap.

## Usable price + quantity panels, ranked

1. **Dominick's personal care** (5.7k UPCs x up to 399 weeks, with promo share) and **Dominick's OJ** (83
   stores x 11 brands x 121 weeks, cross-prices). The best demand-identification data we have.
2. **UCI Online Retail II**: 5.3k SKUs, 2 years of transactions. Same domain as the app.
3. **Indonesia pharmacy** (2k drugs, daily, 1 year) and the **Poland scanner sets** (milk, coffee, sugar,
   RSM): product x outlet x time with real quantities.
4. **Olist**: wide (32.7k products) but thin. About 1.3k products have enough weeks and price variation.
5. **EIA electricity**, the **cigarette panels** (Cigar, Cigarette, CigarettesSW), **airfare**, **cheese**,
   **tuna store-weeks**: small, classic panels with known published answers, useful for validating the
   estimator.
6. **FAOSTAT**: large, but supply-side. Label any fit on it as supply.
7. Price-only or choice-only (BLS, discrete-choice sets, hedonic sets): not direct regression inputs.

## Errors encountered and fixes

1. **Tests:** `FileNotFoundError: [Errno 2] No such file or directory: '.../research/data-collection/data/collection.log'`
   at `src/collection/pipeline.py:87`. Fixed by giving `pipeline.run()` a `log_path` argument (default
   `data/collection.log`, parent created on demand). The tests now pass `tmp_path / "collection.log"`, so
   they never touch the real log. The fixture rows already written to the real log were removed by
   deleting the file.
2. **`open_data` import:** the module did `from .data_loader import CSV_DIR, RAW_DIR, DatasetSpec`, and
   `src/data_loader.py` no longer exists on this branch. Fixed by defining those three names in
   `open_data.py` with the same values as the old module (`data/csv`, `data/raw_downloads`, the same
   `DatasetSpec` dataclass).
3. **Running the legacy loader from history:**
   `AttributeError: 'NoneType' object has no attribute '__dict__'` (in `dataclasses._is_type`) when the
   module was loaded with `importlib` without registering it in `sys.modules`. Fixed in the scratchpad
   runner only. No repo change.
4. **Dominick's (Kilts) download stalled.** `wsha.zip` sat at 42,991,616 of 60,212,411 bytes for more than
   3 minutes (about 350 KB/s before it stopped). I killed it, deleted the partial file and copied the five
   complete zips and UPC files from the earlier clone instead. The aggregation then ran cleanly. All five
   Kilts URLs return HTTP 200 for HEAD requests, so a resumable or retried download would probably work.
5. **`.gitignore` gap:** the root rules `**/data/csv/*.csv` and `**/data/raw_downloads/` do not match
   `data/csv/collected/*.csv` or `data/csv/reference/*.csv`, so 38 files showed as untracked. Fixed by
   adding `research/data-collection/data/.gitignore` containing `*`, which ignores everything under
   `data/`, itself included. 79 of 79 data files now pass `git check-ignore`.
6. **Warnings, no action needed:** urllib3 `NotOpenSSLWarning` (the system Python links against LibreSSL
   2.8.3) and a numpy `RuntimeWarning: Mean of empty slice` in one test fixture.

No Python 3.9 compatibility fixes were needed beyond the above. `from __future__ import annotations` already
covers the `X | None` and `tuple[...]` hints.

Docstring drift, not fixed (only noted): BLS `ap.data.0.Current` now covers 1995-2026, not "1978-present".
EIA gives 15,768 rows, not "~3.7k". FAOSTAT gives 149,938 rows, not 151,277. BLS returned 200 with the
placeholder contact address in `PEP_CONTACT_EMAIL`. No personal address was sent.

## Code changes (uncommitted)

```
research/data-collection/src/open_data.py          | +22 -1  inline CSV_DIR/RAW_DIR/DatasetSpec (data_loader gone)
research/data-collection/src/collection/pipeline.py | +5 -2   LOG_PATH constant, run(..., log_path=LOG_PATH), mkdir parent
research/data-collection/tests/test_collection.py   | +3 -1   tests pass log_path=tmp_path/"collection.log"
research/data-collection/data/.gitignore            | new    "*" (git-ignored itself; never shows as untracked)
```

Nothing committed or pushed. The legacy `data_loader.py` was run from a scratchpad copy taken from git
history (`b21ba29^:legacy/src/data_loader.py`). It was not restored into the repo.
