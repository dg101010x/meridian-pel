"""
Dominick's Finer Foods (Kilts Center) -- Bath & Body / personal-care categories.

The Kilts site serves per-category movement files (store x UPC x week) and a UPC
description file per category with plain `requests.get`, no registration:

    <BASE>/movement_csv-files/<cat>.zip     -> <cat>.csv  (UPC,STORE,WEEK,MOVE,QTY,PRICE,SALE,PROFIT,OK,...)
    <BASE>/upc_csv-files/upc<cat>.csv       -> COM_CODE,NITEM,UPC,DESCRIP,SIZE,CASE

Categories fetched: wsha shampoo, wsoa soap, wtbr toothbrushes, wtpa toothpaste,
wgro grooming aids. Movement files are 0.2-1 GB uncompressed, so each is streamed in
chunks and collapsed to chain-level UPC x week:

    units       sum(MOVE)                           (QTY>1 means PRICE is per bundle;
    avg_price   sum(MOVE*PRICE/QTY) / sum(MOVE)      PRICE/QTY is the per-unit price)
    n_stores    stores with a valid sale that week
    promo_share share of units sold with a SALE code (B/C/S)

Rows are dropped when OK != 1, PRICE <= 0 or MOVE <= 0 (the file records zero-move
weeks as price 0 -- no sale, not a free product).

Run:
    python -m src.dominicks_categories
"""

from __future__ import annotations

import zipfile
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
CSV_DIR = ROOT / "data" / "csv"
RAW_DIR = ROOT / "data" / "raw_downloads"

BASE = "https://www.chicagobooth.edu/-/media/enterprise/centers/kilts/datasets/dominicks-dataset"
UA = {"User-Agent": "Mozilla/5.0"}
CATS_DIR = RAW_DIR / "dominicks_cats"
OUT = CSV_DIR / "dominicks_personal_care.csv"

CATEGORIES = {
    "wsha": "Shampoo",
    "wsoa": "Soap",
    "wtbr": "Toothbrushes",
    "wtpa": "Toothpaste",
    "wgro": "Grooming Aids",
}


def _fetch(url: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        return
    CATS_DIR.mkdir(parents=True, exist_ok=True)
    with requests.get(url, headers=UA, stream=True, timeout=300) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)


def load_upc(code: str) -> pd.DataFrame:
    path = CATS_DIR / f"upc{code[1:]}.csv"
    _fetch(f"{BASE}/upc_csv-files/{path.name}", path)
    upc = pd.read_csv(path, encoding="latin-1", dtype={"UPC": "int64"})
    upc["DESCRIP"] = upc["DESCRIP"].astype(str).str.strip()
    return upc[["UPC", "DESCRIP", "SIZE"]].drop_duplicates("UPC")


def aggregate_category(code: str, label: str) -> pd.DataFrame:
    z = CATS_DIR / f"{code}.zip"
    _fetch(f"{BASE}/movement_csv-files/{code}.zip", z)
    parts = []
    with zipfile.ZipFile(z) as zf, zf.open(f"{code}.csv") as fh:
        for chunk in pd.read_csv(
            fh,
            usecols=["UPC", "STORE", "WEEK", "MOVE", "QTY", "PRICE", "SALE", "OK"],
            dtype={"SALE": "string"},
            chunksize=2_000_000,
        ):
            chunk = chunk[(chunk["OK"] == 1) & (chunk["PRICE"] > 0) & (chunk["MOVE"] > 0) & (chunk["QTY"] > 0)]
            unit_price = chunk["PRICE"] / chunk["QTY"]
            promo = chunk["SALE"].notna() & (chunk["SALE"].str.strip() != "")
            g = pd.DataFrame(
                {
                    "UPC": chunk["UPC"],
                    "WEEK": chunk["WEEK"],
                    "units": chunk["MOVE"],
                    "revenue": chunk["MOVE"] * unit_price,
                    "promo_units": chunk["MOVE"].where(promo, 0),
                    "n_stores": 1,
                }
            ).groupby(["UPC", "WEEK"], as_index=False).sum()
            parts.append(g)
    df = pd.concat(parts).groupby(["UPC", "WEEK"], as_index=False).sum()
    df["avg_price"] = (df["revenue"] / df["units"]).round(4)
    df["promo_share"] = (df["promo_units"] / df["units"]).round(4)
    df = df.merge(load_upc(code), on="UPC", how="left")
    df.insert(0, "category", label)
    df["DESCRIP"] = df["DESCRIP"].fillna("UNKNOWN")
    df = df.rename(columns={"UPC": "upc", "WEEK": "week", "DESCRIP": "description", "SIZE": "size"})
    return df[["category", "upc", "description", "size", "week", "units", "avg_price", "n_stores", "promo_share"]]


def main() -> pd.DataFrame:
    frames = []
    for code, label in CATEGORIES.items():
        df = aggregate_category(code, label)
        print(f"{label:14s} {len(df):>9,} UPC-weeks  {df['upc'].nunique():>5,} UPCs")
        frames.append(df)
    out = pd.concat(frames, ignore_index=True)
    out.to_csv(OUT, index=False)
    print(f"wrote {OUT} ({len(out):,} rows)")
    return out


if __name__ == "__main__":
    main()
