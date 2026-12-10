"""TEMPLATE for a new research source. `python -m src.sources new <source_id>` copies this file to
src/sources/<source_id>.py, registers it, and appends a manifest stub. Then fill in the TODOs.

__TITLE__

Before the first real run:
- Confirm the licence and fill licence_spdx, licence_url, attribution, commercial_use and
  redistribution_class in manifest/sources.yaml. The stub starts as class C with a blocking
  `licence_unreviewed` issue, so nothing can reach priors until a person has read the terms.
- Fetch only through `Fetcher` (src/sources/_fetch.py): it sets a contact User-Agent, rate
  limits, retries, checks robots.txt for pages and caches every response locally.
- Write only through `panel.write`: price per unit in the source's own currency, units >= 0,
  one row per unit x location x period, duplicates summed. Never drop odd rows; flag them.

    python -m src.sources fetch __SOURCE_ID__
    python -m src.manifest refresh && python -m src.manifest check
"""

from __future__ import annotations

import pandas as pd

from .. import panel
from ._fetch import Fetcher

SOURCE_ID = "__SOURCE_ID__"
URL = "TODO: the publisher's download link, API endpoint or page to scrape"


def fetch_raw(fetcher: Fetcher, force: bool = False) -> pd.DataFrame:
    """Pull the upstream data, unchanged, into one DataFrame. All network access lives here.

    Pick the pattern that fits the source:
      path = fetcher.download(URL, force=force)              # a published file
      rows = [r for page in fetcher.socrata(DOMAIN, DATASET, where=..., force=force) for r in page]
      html = fetcher.get_text(URL, force=force)              # a page; robots.txt is checked
    """
    raise NotImplementedError(f"{SOURCE_ID}: write fetch_raw")


def to_panel(raw: pd.DataFrame) -> pd.DataFrame:
    """Map the raw frame onto the canonical panel (src/panel.py REQUIRED, plus any OPTIONAL).

    Pure function, no network: tests feed it a small synthetic frame.
    """
    df = pd.DataFrame({
        "source_id": SOURCE_ID,
        "upstream_dataset": SOURCE_ID,
        "product_id": raw["TODO_product"].astype(str),
        "store_id": pd.NA,                      # or the store/location id, as a string
        "region": "TODO",                       # e.g. US-IA
        "country": "TODO",                      # ISO 3166-1 alpha-2, e.g. US
        "period_start": pd.to_datetime(raw["TODO_date"]),
        "period_days": 1,                       # 1 daily, 7 weekly
        "price": raw["TODO_price"].astype(float),
        "currency": "USD",                      # ISO 4217
        "price_basis": "shelf_price_per_unit",  # say exactly what the price is
        "units": raw["TODO_units"].astype(float),
        "units_basis": "units_sold",
        "relation": "demand",
    })
    df = df.sort_values(["product_id", "period_start"], kind="mergesort").reset_index(drop=True)
    return panel.add_qa_flags(df)


def main(force: bool = False) -> dict:
    fetcher = Fetcher(SOURCE_ID)
    raw = fetch_raw(fetcher, force=force)
    df = to_panel(raw)
    paths = panel.write(df, SOURCE_ID, tag="all")
    stats = {"raw_rows": len(raw), "rows": len(df), "partitions": len(paths),
             "units": int(df["product_id"].nunique()), "requests": fetcher.requests_made}
    print(f"{SOURCE_ID}: {stats}")
    return stats


if __name__ == "__main__":
    main()
