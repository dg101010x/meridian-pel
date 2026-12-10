"""Brazilian supermarkets daily sales (western Parana), into the canonical panel.

Mendeley Data 48xv8626yv (DOI 10.17632/48xv8626yv.1), CC BY 4.0. Top 1,000 products at each of
two supermarkets, one CSV per product and store, 2019-01-01 to 2024-12-31:

    Date, Quantity, UnitValue, OnPromotion, Product cost, Holiday

- UnitValue is the depositor's daily median selling price, in BRL. Prices move within items.
- The calendar is dense: on zero-sales days Quantity is 0, OnPromotion is 0, and UnitValue and
  cost are carried forward from the last sale. Those rows are kept and marked `price_imputed`,
  and their promo flag is set to missing (the file's 0 there is filler, not an observation).
- Quantity is a float because weighed goods sell in kilograms; `uom` stays unknown.
- Net-return rows (Quantity < 0) and rows with no positive price are dropped and counted.
- File names are `<EAN>_<n>.csv`; `n` is kept as `category_raw` (its meaning is not documented).

    python -m src.sources fetch brazil_supermarkets_parana
"""

from __future__ import annotations

import zipfile

import pandas as pd

from .. import panel
from ._fetch import Fetcher

SOURCE_ID = "brazil_supermarkets_parana"
URL = ("https://data.mendeley.com/public-files/datasets/48xv8626yv/files/"
       "d46a517c-5665-469c-b4ca-048b798e0255/file_downloaded")


def fetch_raw(fetcher: Fetcher, force: bool = False) -> pd.DataFrame:
    path = fetcher.download(URL, name="data.zip", force=force)
    frames = []
    with zipfile.ZipFile(path) as zf:
        for name in zf.namelist():
            if not name.endswith(".csv"):
                continue
            market, fname = name.split("/")[-2], name.rsplit("/", 1)[-1][:-4]
            ean, _, cat = fname.partition("_")
            with zf.open(name) as fh:
                d = pd.read_csv(fh)
            d["store"] = market.replace(" ", "_").lower()
            d["ean"], d["cat"] = ean, cat
            frames.append(d)
    return pd.concat(frames, ignore_index=True)


def to_panel(raw: pd.DataFrame) -> pd.DataFrame:
    # 292 rows (0.007%) are net returns (Quantity < 0, some with negative UnitValue). Returns are
    # not demand and the panel forbids negative units, so they are dropped and counted in main().
    raw = raw[raw["Quantity"] >= 0]
    sold = raw["Quantity"] > 0
    df = pd.DataFrame({
        "source_id": SOURCE_ID,
        "upstream_dataset": "mendeley_48xv8626yv",
        "product_id": raw["ean"].astype(str),
        "store_id": raw["store"].astype(str),
        "region": "BR-PR",
        "country": "BR",
        "period_start": pd.to_datetime(raw["Date"]),
        "period_days": 1,
        "price": raw["UnitValue"].astype(float),
        "currency": "BRL",
        "price_basis": "daily_median_selling_price",
        "units": raw["Quantity"].astype(float),
        "units_basis": "units_or_kg_sold",
        "relation": "demand",
        "unit_cost": raw["Product cost"].astype(float),
        "cost_basis": "reported_product_cost",
        "promo_flag": (raw["OnPromotion"] == 1).where(sold),
        "price_imputed": ~sold,
        "category_raw": raw["cat"].astype(str),
        "channel": "supermarket",
    })
    # A carried-forward price of 0 cannot be logged; those rows have no usable price at all.
    df = df[df["price"] > 0]
    df = df.sort_values(["product_id", "store_id", "period_start"], kind="mergesort").reset_index(drop=True)
    df = panel.add_qa_flags(df)
    neg = df["unit_cost"].notna() & (df["unit_cost"] > df["price"])
    df.loc[neg, "qa_flags"] = df.loc[neg, "qa_flags"].apply(lambda f: f + ["negative_margin"])
    return df


def main(force: bool = False) -> dict:
    fetcher = Fetcher(SOURCE_ID)
    raw = fetch_raw(fetcher, force=force)
    df = to_panel(raw)
    paths = panel.write(df, SOURCE_ID, tag="all")
    stats = {"raw_rows": len(raw), "rows": len(df), "sold_rows": int((df["units"] > 0).sum()),
             "dropped_returns": int((raw["Quantity"] < 0).sum()),
             "dropped_returns_or_no_price": len(raw) - len(df), "partitions": len(paths),
             "products": int(df["product_id"].nunique()), "stores": int(df["store_id"].nunique()),
             "negative_margin": int(df["qa_flags"].apply(lambda f: "negative_margin" in f).sum())}
    print(f"{SOURCE_ID}: {stats}")
    return stats


if __name__ == "__main__":
    main()
