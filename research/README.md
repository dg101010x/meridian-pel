# Research

Earlier, exploratory work that is not part of the running app. Nothing here is imported by the web app or deployed.

- `data-collection/` collects open price-and-quantity datasets (Rdatasets teaching panels, EIA electricity, BLS
  average prices, FAOSTAT, Olist, Dominick's category lists) and normalises them into one observation schema.
  Run from that folder: `pip install -r requirements.txt` then `python -m pytest tests`. Downloaded data
  is git-ignored and can be re-fetched.
  - `manifest/sources.yaml` lists every source once: licence, redistribution class, relation (demand, supply,
    choice and so on), known issues, whether it may feed category priors, and a hash and row count per file.
  - `python -m src.sources` lists the sources that have a loader; `python -m src.sources fetch <id>` runs one.
  - `python -m src.sources new <id>` scaffolds a new source (loader, registry entry, manifest stub). New loaders
    fetch through `src/sources/_fetch.py` (contact User-Agent, rate limit, retries, robots.txt, on-disk cache,
    Socrata paging). See [`data-collection/ADDING_A_SOURCE.md`](data-collection/ADDING_A_SOURCE.md).
  - `python -m src.manifest check` checks the rules and reports local files that changed;
    `python -m src.manifest refresh` re-records hashes and row counts after a fetch.
  - `src/panel.py` defines the canonical research panel (one row per unit x location x period, written to
    `data/panel/source_id=<id>/year=<yyyy>/`). New loaders should write through it.
  - `python -m src.fits` runs every fit through the shared estimator (`src/estimate.py`) and writes
    `data/fits/<run_id>/fits.parquet`. `tests/test_fits.py` holds the known-answer checks.
- `hf_model_comparison.py` is the original comparison of three Hugging Face models for the plain-language
  summaries. It targets an inference endpoint that has since been retired; the app now uses the model named in
  `lib/ai/huggingface.ts`.

The first version of the app, a FastAPI demo, is preserved in the history at commit
[`280c7e9`](https://github.com/dg101010x/price-elasticity-predictor/tree/280c7e9cd8af5cb9ce3ecc7c4d3d90a252578d55/legacy).
