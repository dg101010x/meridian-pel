# Research

Earlier, exploratory work that is not part of the running app. Nothing here is imported by the web app or deployed.

- `data-collection/` collects open price-and-quantity datasets (Rdatasets teaching panels, EIA electricity, BLS
  average prices, FAOSTAT, Olist, Dominick's category lists) and normalises them into one observation schema.
  Run from that folder: `pip install pandas requests pytest` then `python -m pytest tests`. Downloaded data is
  git-ignored and can be re-fetched.
- `hf_model_comparison.py` is the original comparison of three Hugging Face models for the plain-language
  summaries. It targets an inference endpoint that has since been retired; the app now uses the model named in
  `lib/ai/huggingface.ts`.

The first version of the app, a FastAPI demo, is preserved at the git tag
[`legacy-fastapi-demo`](https://github.com/dg101010x/price-elasticity-predictor/tree/legacy-fastapi-demo).
