"""Dominick's personal care at store level, into the canonical panel (audit item C3).

The older `src.dominicks_categories` collapses stores into a chain-level UPC x week average.
That throws away the cross-store price variation that identifies demand and mixes in how many
stores sold the item. This loader keeps one row per UPC x store x week instead and keeps the
three things the old one dropped:

- PROFIT: gross margin %, so unit_cost = price x (1 - PROFIT/100) on weeks with sales.
- SALE: the promotion code (B bonus buy, C coupon, S price reduction; G also appears, meaning
  unknown, so it is kept as a code and counted as a promotion).
- Zero-sales weeks. The file records PRICE = 0 when MOVE = 0, so the shelf price in those weeks
  is carried forward from the last week with a sale and marked `price_imputed`. Zeros before a
  store first sold a UPC or after it last sold it are dropped: the item was most likely not
  stocked, and no price can be carried there. Zeros inside that span are kept, and a zero
  against a high trailing mean is marked as a possible stock-out.

Rows with OK = 0 (flagged by Kilts as bad data) are dropped. Class C (Kilts terms, academic
research only): the output stays local and must never feed product priors.

    python -m src.sources fetch dominicks_store_movement
"""

from __future__ import annotations

import zipfile

import numpy as np
import pandas as pd

from .. import panel
from ..dominicks_categories import CATEGORIES, CATS_DIR, BASE, _fetch, load_upc

SOURCE_ID = "dominicks_store_movement"
WEEK1 = pd.Timestamp("1989-09-14")
USECOLS = ["UPC", "STORE", "WEEK", "MOVE", "QTY", "PRICE", "SALE", "PROFIT", "OK"]


def load_category(code: str) -> tuple[pd.DataFrame, dict]:
    """Read one category's movement file and return (canonical frame, row accounting)."""
    z = CATS_DIR / f"{code}.zip"
    _fetch(f"{BASE}/movement_csv-files/{code}.zip", z)
    with zipfile.ZipFile(z) as zf, zf.open(f"{code}.csv") as fh:
        raw = pd.read_csv(fh, usecols=USECOLS, dtype={"SALE": "string"})
    stats = {"raw_rows": len(raw)}

    raw = raw[raw["OK"] == 1]
    stats["dropped_not_ok"] = stats["raw_rows"] - len(raw)
    # A sale with no recorded price, or a zero bundle size, cannot be priced.
    bad = (raw["MOVE"] > 0) & ((raw["PRICE"] <= 0) | (raw["QTY"] <= 0))
    stats["dropped_sale_without_price"] = int(bad.sum())
    raw = raw[~bad].sort_values(["UPC", "STORE", "WEEK"], kind="mergesort").reset_index(drop=True)

    sold = raw["MOVE"] > 0
    unit_price = (raw["PRICE"] / raw["QTY"]).where(sold)
    unit = [raw["UPC"], raw["STORE"]]

    # Active span: between the first and last week this store sold this UPC.
    seen_before = sold.groupby(unit).cumsum() > 0
    seen_after = sold[::-1].groupby([u[::-1] for u in unit]).cumsum()[::-1] > 0
    keep = seen_before & seen_after
    stats["dropped_zero_outside_active_span"] = int((~keep).sum())

    price = unit_price.groupby(unit).ffill()
    raw, price, unit_price, sold = raw[keep], price[keep], unit_price[keep], sold[keep]

    code_str = raw["SALE"].str.strip().replace("", pd.NA)
    margin = (raw["PROFIT"] / 100).where(sold)
    df = pd.DataFrame({
        "source_id": SOURCE_ID,
        "upstream_dataset": "dominicks",
        "product_id": raw["UPC"].astype(str),
        "store_id": raw["STORE"].astype(str),
        "region": "US-IL",
        "country": "US",
        "period_start": WEEK1 + pd.to_timedelta((raw["WEEK"] - 1) * 7, unit="D"),
        "period_days": 7,
        "price": price.round(4),
        "currency": "USD",
        "price_basis": "shelf_price_per_unit",
        "units": raw["MOVE"].astype(float),
        "units_basis": "units_sold",
        "relation": "demand",
        "unit_cost": (unit_price * (1 - margin)).round(4),
        "cost_basis": "price_x_(1-gross_margin)",
        "promo_flag": code_str.notna() & sold,
        "promo_code": code_str.where(sold),
        "price_imputed": ~sold,
        "category_raw": CATEGORIES[code],
        "category_canonical": "personal_care/" + CATEGORIES[code].lower().replace(" ", "_"),
        "industry_id": "pharmacy",
        "channel": "supermarket",
    })
    upc = load_upc(code).rename(columns={"UPC": "_upc", "SIZE": "pack_size"})
    df["pack_size"] = raw["UPC"].map(upc.set_index("_upc")["pack_size"]).astype("string").str.strip()

    df = panel.add_qa_flags(df)
    neg_margin = df["unit_cost"].notna() & (df["unit_cost"] > df["price"])
    df.loc[neg_margin, "qa_flags"] = df.loc[neg_margin, "qa_flags"].apply(lambda f: f + ["negative_margin"])

    stats.update(
        rows=len(df), zero_rows_kept=int((df["units"] == 0).sum()),
        possible_stockouts=int(df["stockout_flag"].sum()),
        stores=int(df["store_id"].nunique()), upcs=int(df["product_id"].nunique()),
    )
    return df, stats


def main() -> dict:
    report = {}
    for code, label in CATEGORIES.items():
        df, stats = load_category(code)
        paths = panel.write(df, SOURCE_ID, tag=code)
        stats["partitions"] = len(paths)
        report[code] = stats
        print(f"{label:14s} {stats['rows']:>10,} rows  {stats['stores']:>3} stores  {stats['upcs']:>5,} UPCs  "
              f"zeros kept {stats['zero_rows_kept']:>9,}  stock-outs {stats['possible_stockouts']:>7,}  "
              f"dropped: not-OK {stats['dropped_not_ok']:,}, outside span {stats['dropped_zero_outside_active_span']:,}")
        del df
    return report


if __name__ == "__main__":
    main()
