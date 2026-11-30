# 02 — New data sources for Meridian

Agent 2 of 4 (new data sources). This is research only: no files were downloaded and no code was changed.
Date: 2026-11-18.

**Already in the repo** (`research/data-collection/src/`): Rdatasets teaching panels, EIA electricity, BLS Average
Prices, FAOSTAT, Olist, and Dominick's category lists. These are noted below only where something new applies.

**How to read the tables**
- `P+Q`: the source has price and quantity sold.
- `ΔP`: price really changes over time for the same item.
- `Fit`: how close the source is to a small US shop (5 = very close).
- `Effort`: how much work ingestion takes (L = low, M = medium, H = high).
- `✓` means I verified the claim on the source page or a reliable mirror this session.
- `?` means the claim is unverified and comes from memory or a secondary source. Check it before relying on it.
  This matters most for **licences**.

---

## A. Ranked table: transaction / price–quantity data (best first)

| # | Source | URL | Licence / terms | Access | Size | Granularity | P+Q | ΔP | Geo | Fit | Effort |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **dunnhumby "Breakfast at the Frat"** | https://www.dunnhumby.com/source-files/ | Free download for teaching and research. Commercial use is unclear `?` (read the T&Cs inside the zip). | Direct download (form) | 156 weeks, 5 products × 3 brands × 4 categories, ~79 stores `?` | product × store × week | Y ✓ (units, spend) | Y ✓ (Base Price **and** Shelf Price, plus display/feature/TPR flags) | US (stores in 4 states `?`) | 3 | L |
| 2 | **Iowa Liquor Sales** | https://catalog.data.gov/dataset/iowa-liquor-sales (data.iowa.gov `m3tr-qhgy`) | CC0 ✓ (the per-year 2024+ files are CC BY 4.0 ✓) | Socrata API / CSV (big: tens of millions of rows `?`). **Pull through the API with filters, not the full dump.** | 2012 to today, every invoice line | item × store (licensee) × day | Y ✓ (state bottle retail price, bottles sold) | Y (the state changes list prices) | Iowa, store address and lat/long | 4 (real US convenience, grocery and liquor stores) | M |
| 3 | **French Bakery daily sales** (Kaggle, matthieugimbert) | https://www.kaggle.com/datasets/matthieugimbert/french-bakery-daily-sales | **Unverified** `?` | Kaggle account | 234,005 rows ✓, Jan 2021 to Sep 2022 ✓ | ticket line × datetime | Y ✓ (Quantity, unit_price) | Probably (some 2022 price rises reported) `?` | France, one bakery | 5 (single real bakery) | L |
| 4 | **Coffee vending sales** (Kaggle, ihelon) | https://www.kaggle.com/datasets/ihelon/coffee-sales | **Unverified** `?` | Kaggle account | ~3.5k to 3.9k transactions ✓, Mar 2024 to 2025 ✓ | transaction × datetime | Y (one cup per row, `money`, `coffee_name`) ✓ | Possibly `?` | Ukraine, one machine | 4 | L |
| 5 | **M5 / Walmart** | https://www.kaggle.com/competitions/m5-forecasting-accuracy | Kaggle competition rules `?`. Zenodo mirror says CC BY 4.0 ✓ (https://zenodo.org/records/12636070). Check before any commercial use. | Kaggle (accept rules) or Zenodo | ~30k item-store series, 1,941 days, 10 stores | item × store × week price; item × store × day units | Y | Y (weekly `sell_prices`) | CA, TX, WI | 3 | M |
| 6 | **UCI Online Retail II** | https://archive.ics.uci.edu/dataset/502/online+retail+ii | **CC BY 4.0** ✓ | Direct download (43.5 MB xlsx) | 1,067,371 rows ✓, Dec 2009 to Dec 2011 | invoice line | Y ✓ | Y (UnitPrice varies by date and quantity) | UK wholesaler, global customers | 2 | L |
| 7 | **UCI Online Retail (I)** | https://archive.ics.uci.edu/dataset/352/online+retail | CC BY 4.0 `?` (same owner) | Direct download | 541,909 rows `?`, 2010 to 2011 | invoice line | Y | Y | UK | 2 | L (a subset of II, so ingest only one of them) |
| 8 | **Dominick's full movement files** (Kilts) | https://www.chicagobooth.edu/research/kilts/research-data/dominicks | **"Academic research purposes only"** ✓. Commercial use and redistribution are not addressed. | Direct download per category (CSV) | 25+ categories, 3,500+ UPCs, ~100 stores, ~1989 to 1997 ✓ | UPC × store × week | Y ✓ (price, units, profit margin, deal code) | Y | Chicago | 3 | M (the repo already has the category lists) |
| 9 | **dunnhumby "Carbo-Loading"** | https://www.dunnhumby.com/source-files/ | Same as #1 `?` | Direct download | 2 years ✓, household transactions for pasta, sauce, syrup and pancake mix ✓ | transaction (household × UPC × store × day) | Y (units, dollar sales) | Y (coupons, display/feature) `?` | US (2 regions `?`) | 3 | M |
| 10 | **dunnhumby "The Complete Journey"** | https://www.dunnhumby.com/source-files/ | Same as #1 `?` | Direct download | 2,500 households ✓, 2 years ✓, all store purchases ✓ | transaction | Y (quantity, sales value, retail and coupon discounts) | Y (implied shelf price = (sales + discounts) / qty) | US, one retailer | 3 | M |
| 11 | **Corporación Favorita** | https://www.kaggle.com/competitions/favorita-grocery-sales-forecasting | Kaggle competition rules, likely non-commercial `?` | Kaggle (accept rules) | 125M rows `?`, 54 stores, 2013 to 2017 | item × store × day | **N** (units and `onpromotion` only, no price) ✓ | N | Ecuador | 2 | M (useful for promo lift, not elasticity) |
| 12 | **IRI / Circana Academic Dataset** | https://pubsonline.informs.org/page/mksc/online-databases | Research licence, fee (ISMS grants available) ✓. Commercial use very likely barred `?` | Application + fee | 30 categories, 47 US markets, 2001 to 2011 ✓ | UPC × store × week `?` | Y ✓ | Y ✓ (price + promotion) | US | 3 | H |
| 13 | **NielsenIQ Retail Scanner / Consumer Panel** (Kilts) | https://www.chicagobooth.edu/research/kilts/datasets/nielsen | **Academic only, no consulting or commercial use** ✓ (policies page) | Institutional subscription | ~35k–50k stores, 2006 onwards | UPC × store × week | Y | Y | All US | 4 (includes convenience stores) | H (not usable for a commercial product) |
| 14 | **Retail Price Optimization** (Kaggle, suddharshan) | https://www.kaggle.com/datasets/suddharshan/retail-price-optimization | Unverified `?` | Kaggle | ~676 rows `?` | product × month | Y ✓ (qty, unit_price) | Y | Brazil (derived from Olist `?`) | 2 | L (adds **competitor prices** comp_1..3 ✓) |
| 15 | **Maven Roasters coffee shop sales** | https://mavenanalytics.io/data-playground/coffee-shop-sales (mirror: kaggle `ahmedabbas757/coffee-sales`) | Maven playground terms `?` | Direct download | 149,116 transactions ✓, Jan to Jun 2023 ✓, 3 stores ✓ | transaction line | Y ✓ (transaction_qty, unit_price) | **Likely N** (fictional, fixed menu prices `?`) | "NYC", **fictional** ✓ | 4 for schema, 1 for signal | L |
| 16 | **Maven Pizza Place sales** | https://mavenanalytics.io/data-playground/pizza-place-sales | Maven terms `?` | Direct download | ~48.6k pizzas ✓, 2015 | order line | Y ✓ | Likely N `?` | Fictional ✓ | 4 for schema, 1 for signal | L |
| 17 | **Maven Restaurant Orders** | https://mavenanalytics.io/data-playground | Maven terms `?` | Direct download | ~12k items `?`, one quarter | order line + menu table | Y | N (one price per item) ✓ | Fictional | 3 for schema | L |
| 18 | **Instacart Market Basket** | https://www.kaggle.com/c/instacart-market-basket-analysis | Non-commercial `?` | Kaggle | 3M orders | order line | **N** (no prices) | N | US | 1 | Skip |
| 19 | **H&M Personalized Fashion** | https://www.kaggle.com/competitions/h-and-m-personalized-fashion-recommendations | Competition rules `?` | Kaggle | 31M rows | transaction | Partial (price is **normalised** `?`) | Y | Nordic online + stores | 1 | Skip |
| 20 | **Rossmann Store Sales** | https://www.kaggle.com/c/rossmann-store-sales | Competition rules `?` | Kaggle | 1,115 stores, 2.5 years | store × day | **N** (store revenue + promo flag, no product price) | N | Germany | 1 | Skip |
| 21 | **Tesco Grocery 1.0** | https://figshare.com/collections/Tesco_Grocery_1_0/4769354 | Licence not stated in snippets `?` (paper is CC) | Figshare download | 420M items ✓, 411 stores ✓, 2015 ✓ | **area (LSOA/ward) × year aggregates** ✓ | N (nutrition and volume per area, no item prices) | N | London | 1 | Skip for elasticity |
| 22 | **dunnhumby "Let's Get Sort-of-Real"** | https://www.dunnhumby.com/source-files/ | Same as #1 | Direct download (very large) | 300M transactions ✓, 760 stores, 117 weeks ✓ | transaction | Y | Y `?` | **Synthetic** ("dummy data") ✓ | 1 | H; useful only as a stress test |
| 23 | **Square Sandbox / Shopify dev store** | https://developer.squareup.com/docs/devtools/sandbox/overview | Developer ToS | Developer account | Whatever you seed | — | Only what you create | N | — | 5 for schema, 0 for signal | L. Use for integration tests, not training. |
| — | Olist (**already ingested**) | https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce | CC BY-NC-SA 4.0 `?` | Kaggle | 100k orders | order line | Y | Y | Brazil | 2 | Done |

**Restaurant and cafe datasets, summary.** I could not find a public dataset of *real* US cafe or restaurant
item-level sales with documented price changes. The Kaggle and Maven cafe and pizza sets are fictional or
synthetic: they are good for testing the schema and the ingestion path, and bad for estimating elasticity. The
two real single-shop sets, French Bakery (#3) and coffee vending (#4), are the closest real data to our users,
but neither is in the US. Paid alternatives exist but were not evaluated: Toast and Square aggregate
benchmarks, and restaurant panels from Womply, Earnest or Bloomberg Second Measure. Real US cafe data will
most likely come from Meridian's own Square-connected users (with consent) or from a design-partner shop.

---

## B. Secondary signals: priors, features, context

| # | Source | URL | Licence | Access | What it gives Meridian | Fit | Effort |
|---|---|---|---|---|---|---|---|
| S1 | **Andreyeva, Long & Brownell 2010**, US food price elasticities | https://pmc.ncbi.nlm.nih.gov/articles/PMC2804646 | Open-access article (cite it) | Read Table 1 | **Category priors, verified ✓** (absolute mean, 95% CI): food away from home 0.81 (0.56–1.07); soft drinks 0.79 (0.33–1.24); juice 0.76; beef 0.75; pork 0.72; fruit 0.70; poultry 0.68; dairy 0.65; cereals 0.60; milk 0.59; vegetables 0.58; fish 0.50; fats/oils 0.48; cheese 0.44; sweets/sugars 0.34; eggs 0.27. Built from 160 studies. | 5 | L (16 rows, hand-encode) |
| S2 | **USDA ERS Commodity & Food Elasticities** | https://www.ers.usda.gov/data-products/commodity-and-food-elasticities/download-the-data | US government, public domain | Excel download. **Discontinued, no longer updated** ✓ | Hundreds of literature own-price, cross-price and income elasticities, mainly US and China ✓ | 4 | L–M |
| S3 | **Bijmolt, van Heerde & Pieters 2005** (JMR), brand price-elasticity meta-analysis | https://doi.org/10.1509/jmkr.42.2.141.62296 | Paywalled article | Read paper | Mean brand-level elasticity about **−2.62** over 1,851 estimates `?`. Moderators: durables vs FMCG, temporary vs regular price. Use as a prior on **brand/SKU** elasticity, which is larger in magnitude than category elasticity. | 4 | L |
| S4 | **Tellis 1988** (JMR), price-elasticity meta-analysis | https://doi.org/10.1177/002224378802500402 | Paywalled | Read paper | Mean about **−1.76** over 367 estimates `?`. Older baseline for S3. | 3 | L |
| S5 | **Powell et al. 2013** (Obesity Reviews), US food and beverage elasticities | https://doi.org/10.1111/obr.12002 | Paywalled `?` | Read paper | SSB about −1.21, fast food about −0.52, fruit/veg about −0.48 `?`. Good cafe and corner-store priors. | 4 | L |
| S6 | **USDA ERS F-MAP** (Food-at-Home Monthly Area Prices) | https://www.ers.usda.gov/data-products/food-at-home-monthly-area-prices/ | Public domain `?` | CSV download | Monthly prices for about 90 food groups × 15 US areas, 2012 to 2018, built from Circana scanner data `?` | 3 | L |
| S7 | **BLS CPI** (series + API); the repo already has BLS AP | https://www.bls.gov/developers/ | Public domain | Free API key | Category and metro inflation, used to deflate prices and give "is my price behind inflation" context | 4 | L |
| S8 | **Open Prices** (Open Food Facts) | https://prices.openfoodfacts.org/ · https://huggingface.co/datasets/openfoodfacts/open-prices | **ODbL** ✓ (share-alike on the derived DB). Proof images CC BY-SA 4.0 ✓ | Parquet, updated daily ✓ | Crowdsourced **shelf prices** (no quantity) by barcode, store and date. Competitor or "market price" reference for packaged goods. US coverage is thin `?` | 3 | L |
| S9 | **Census ACS 5-year** | https://www.census.gov/data/developers/data-sets/acs-5year.html | Public domain | Free API | Income, age, household size and commuting by tract or ZIP. Store-level demand-shifter features. | 3 | L |
| S10 | **NOAA GHCN-Daily / Open-Meteo** | https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-daily · https://open-meteo.com/ | NOAA public domain. Open-Meteo data CC BY 4.0; its free API is **non-commercial**, paid tier for commercial use `?` | API | Daily temperature and precipitation, important for cafes (iced vs hot drinks). Prefer NOAA for commercial use. | 4 | L |
| S11 | **FRED** | https://fred.stlouisfed.org/docs/api/fred/ | Mostly public domain; some series carry third-party terms | Free API | Gas price, unemployment and CPI by metro | 2 | L |
| S12 | **Zillow ZHVI / ZORI** | https://www.zillow.com/research/data/ | Free with attribution; check the Terms of Use `?` | CSV | Neighbourhood affluence proxy by ZIP | 2 | L |
| S13 | **Advan / SafeGraph foot traffic via Dewey** | https://libguides.mit.edu/deweydata | **Academic and non-commercial only** ✓. SafeGraph discontinued public free access ✓ | University subscription | Visits per POI (cafes, convenience stores). A good demand shifter, but not usable commercially without a paid licence. | 4 | H |
| S14 | **Kilts Syndigo** (product attributes) | https://www.chicagobooth.edu/research/kilts/datasets/syndigo | "No commercial or business purposes" ✓ | Academic | UPC attributes | 1 | Skip |

---

## C. Top 5 to ingest next, and why

1. **dunnhumby Breakfast at the Frat (#1).** It is the only free US dataset with a clean **base price vs shelf
   price** split, plus display, feature and TPR flags, at product × store × week. That lets us separate regular
   price elasticity from promo lift, which is exactly the "should I raise my price" question. It is small, so
   ingestion effort is low. Before shipping anything trained on it, read the licence in the zip.
2. **Iowa Liquor Sales (#2).** It is **CC0**, US, real, and covers thousands of identifiable small stores
   (convenience, grocery, liquor) with daily price and quantity and genuine list-price changes. It is the best
   commercially safe US source. Caveat: the rows are store purchases from the state wholesaler, not consumer
   sales, so treat it as a demand proxy. Pull it through the Socrata API filtered by store or category; do not
   bulk-download it.
3. **Andreyeva 2010 + USDA ERS elasticity DB (S1, S2) as Bayesian priors.** These are tiny, public, and give
   per-category priors right away (for example cafe/food-away-from-home about −0.8 and soft drinks about −0.8).
   They help most in Meridian's cold-start case, where a shop has few price changes. Add Bijmolt (−2.6) as the
   prior for SKU-level within-category elasticity.
4. **French Bakery (#3) + coffee vending (#4).** These are real single-shop POS data with the same shape as a
   Square export (ticket lines, item names, unit price). They are ideal **benchmark and holdout** sets for the
   Square ingestion path and the small-n estimators. First confirm the Kaggle licence and whether unit_price
   actually changes over time.
5. **M5 sell_prices + sales (#5).** It is US and large-scale, with weekly price variation across 3,049 items
   and 10 stores. It is the best broad training corpus for learning how elasticity varies by category. Check the
   Kaggle rules versus the Zenodo CC BY 4.0 claim before using it beyond research.

Honourable mentions: UCI Online Retail II (clean CC BY 4.0 and easy, but a B2B gift wholesaler), NOAA weather
plus ACS as features, and Open Prices for competitor shelf prices.

**Do not prioritise:** Instacart (no prices), Rossmann (no product prices), H&M (normalised prices), Tesco 1.0
(area aggregates), Favorita (no prices), Nielsen, IRI and Dewey (academic-only, which conflicts with a
commercial product), and the Maven/Kaggle synthetic cafe sets for anything except schema tests.

## D. Unverified items: confirm before relying on them
- Kaggle licences for French Bakery, coffee vending (ihelon), Retail Price Optimization, Favorita, M5, H&M,
  Instacart and Olist. Kaggle pages were not fetched directly.
- The dunnhumby Source Files licence text sits inside each zip. The page I fetched only describes contents.
- Dominick's: "academic research only" is verified. Whether it permits commercial model training is not, and
  the conservative reading is that it does not. This also affects the Dominick's data already in the repo.
- The Bijmolt (−2.62), Tellis (−1.76) and Powell (−1.21 SSB) figures are from memory. Only Andreyeva Table 1
  was verified.
- Iowa Liquor total row count and the current API endpoint (data.iowa.gov vs the new Iowa Data Hub).
- Whether the French Bakery and coffee vending prices actually change within the sample.
