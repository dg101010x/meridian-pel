# 05 · Fits with the shared estimator (step 5)

Run on 2026-11-20 with `python -m src.fits` from `research/data-collection` (about 27 seconds). The output
is `data/fits/<run_id>/fits.parquet`, which stays local. This page records the numbers.

**Estimator** (`src/estimate.py`): log(units) on log(price), with any number of absorbed fixed effects, OLS or
2SLS, and cluster-robust (CR1) or HC1 standard errors. `tests/test_estimate.py` checks it on simulated data
with a known answer:
- It matches a dummy-variable regression to 1e-8.
- It recovers −1.5 under two-way FE, where pooled OLS is biased.
- IV removes a simultaneity bias that OLS keeps.
- Clustered 95% intervals cover the truth in 90–99% of 200 draws.

## Known-answer tests

All four reproduce the published value. `tests/test_fits.py` fails if any leaves its range.

| Fit | Estimate (SE) | Published | First-stage F |
|---|---|---|---|
| Porter rail freight, IV on cartel, ice + season | −0.867 (0.134) | −0.87 (AER `ivreg` example) | 216 |
| Graddy Fulton fish, IV on wave2 + wave3, day dummies | −0.816 (0.332) | about −0.8 to −1.1 | 19 |
| Stock–Watson cigarettes 1995, IV on sales and cigarette tax, income | −1.277 (0.247) | −1.28 | 250 |
| bayesm Dominick's OJ, store × brand FE | −3.100 (0.036) | −3.10 | n/a |

## Retail candidates

All of these are descriptive (no instrument). Promotion controls are used where the source has them.
Whether a fit may feed a prior is decided in step 6 by the gate, not here.

| Fit | Estimate (SE) | Clusters | Notes |
|---|---|---|---|
| Dominick's OJ, + deal, feat, store × week FE | −3.35 (0.04) | 913 store × brand | Brand level, so above category level as expected |
| bayesm tuna, + sale flags | −3.94 (0.52) | 7 | Too few clusters, so the gate drops it |
| bayesm cheese, + display | −2.38 (0.13) | 88 | |
| PriceIndices milk (monthly) | −2.84 (0.42) | 106 | Far above the dairy literature (about −0.6); promotions are not flagged |
| PriceIndices coffee | −1.38 (0.21) | 79 | |
| PriceIndices sugar | −3.58 (0.58) | 11 | Too few clusters |
| Zenodo dataRSM | −0.12 (0.04) | 138 | Only 13 months, so little time variation within a unit |
| Avocado, California, month FE | −0.61 (0.05) | n/a | One series, so the gate drops it |
| Dominick's store: shampoo | −1.05 (0.03) | 2,930 UPCs | Class C: research only |
| Dominick's store: soap | −1.77 (0.14) | 334 | Stable now; at chain level the sign flipped (+0.04) |
| Dominick's store: toothbrushes | −0.84 (0.05) | 491 | |
| Dominick's store: toothpaste | −1.59 (0.06) | 608 | |
| Dominick's store: grooming aids | −0.86 (0.04) | 1,381 | |

The Dominick's store fits use UPC × store and store × week fixed effects and a promo flag, clustered on UPC.
They are close to the audit's promotion-controlled chain-level diagnostics, except for soap, which is now well
behaved.

## What to watch in step 6

- When promotions are unflagged, sources come out more elastic (milk, sugar). Section 5.5 already plans to
  inflate their SE or shrink them toward 0. These two are the test case.
- Brand-level fits (OJ, tuna) must stay out of category priors or be carried as `level: brand`.
- Each upstream dataset counts once. OJ and tuna share `dominicks`, but they are different categories, so
  both can stay.
