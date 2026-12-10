"""
Olist Brazilian e-commerce (2016-2018) -> product x week price/quantity panel.

Source: Olist public dataset (CC BY-NC-SA 4.0 -- non-commercial use). Kaggle is the
canonical host but needs a login; the unmodified CSVs are mirrored on GitHub at
dujiaying/olist (data/), fetched here with a bare requests.get.

Each order_items row is one unit sold. Units are counted per product per purchase
week for non-canceled orders; price is the mean item price in BRL. Olist categories are
mapped onto this project's SKU categories so the thin gift-shop categories (Electronics,
Fragrance, Party, Flowers, Garden, Hardware, Textiles, Bath & Body, Signs & Wall Art)
get real transaction data.

Run:
    python -m src.olist
"""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw_downloads" / "olist"
OUT = ROOT / "data" / "csv" / "olist_orders_panel.csv"
BASE = "https://raw.githubusercontent.com/dujiaying/olist/HEAD/data"
FILES = [
    "olist_order_items_dataset.csv",
    "olist_products_dataset.csv",
    "olist_orders_dataset.csv",
    "product_category_name_translation.csv",
]

# Olist (English) category -> project category. Unlisted categories keep project_category empty.
CATEGORY_MAP = {
    "electronics": "Electronics & Gadgets", "computers_accessories": "Electronics & Gadgets",
    "telephony": "Electronics & Gadgets", "audio": "Electronics & Gadgets",
    "consoles_games": "Electronics & Gadgets", "tablets_printing_image": "Electronics & Gadgets",
    "small_appliances": "Electronics & Gadgets", "pc_gamer": "Electronics & Gadgets",
    "perfumery": "Fragrance & Candles",
    "party_supplies": "Party & Celebration", "christmas_supplies": "Christmas & Seasonal",
    "flowers": "Artificial Flowers & Plants",
    "garden_tools": "Garden & Outdoor",
    "construction_tools_construction": "Hardware & Furniture", "construction_tools_lights": "Home Decor & Lighting",
    "construction_tools_safety": "Hardware & Furniture", "costruction_tools_garden": "Garden & Outdoor",
    "costruction_tools_tools": "Hardware & Furniture", "home_construction": "Hardware & Furniture",
    "furniture_decor": "Home Decor & Lighting", "furniture_living_room": "Hardware & Furniture",
    "furniture_bedroom": "Hardware & Furniture", "furniture_mattress_and_upholstery": "Textiles & Bedding",
    "office_furniture": "Hardware & Furniture", "kitchen_dining_laundry_garden_furniture": "Hardware & Furniture",
    "bed_bath_table": "Textiles & Bedding", "home_comfort": "Textiles & Bedding",
    "home_confort": "Textiles & Bedding",
    "health_beauty": "Bath & Body", "diapers_and_hygiene": "Bath & Body",
    "art": "Signs & Wall Art", "arts_and_craftmanship": "Signs & Wall Art",
    "housewares": "Kitchen & Dining", "kitchen_dining_laundry": "Kitchen & Dining",
    "toys": "Toys & Games", "luggage_accessories": "Bags & Storage",
    "fashion_bags_accessories": "Bags & Storage", "watches_gifts": "Jewelry & Accessories",
    "stationery": "Stationery & Cards", "lights": "Home Decor & Lighting",
}


def _fetch() -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    for f in FILES:
        dest = RAW / f
        if dest.exists() and dest.stat().st_size:
            continue
        r = requests.get(f"{BASE}/{f}", timeout=120)
        r.raise_for_status()
        dest.write_bytes(r.content)


def build() -> pd.DataFrame:
    _fetch()
    items = pd.read_csv(RAW / "olist_order_items_dataset.csv", usecols=["order_id", "product_id", "price"])
    orders = pd.read_csv(RAW / "olist_orders_dataset.csv", usecols=["order_id", "order_status", "order_purchase_timestamp"])
    prods = pd.read_csv(RAW / "olist_products_dataset.csv", usecols=["product_id", "product_category_name"])
    tr = pd.read_csv(RAW / "product_category_name_translation.csv")
    orders = orders[~orders["order_status"].isin(["canceled", "unavailable"])]
    df = items.merge(orders, on="order_id").merge(prods, on="product_id", how="left")
    df = df.merge(tr, on="product_category_name", how="left")
    df["olist_category"] = df["product_category_name_english"].fillna(df["product_category_name"]).fillna("unknown")
    ts = pd.to_datetime(df["order_purchase_timestamp"])
    df["week_start"] = (ts - pd.to_timedelta(ts.dt.weekday, unit="D")).dt.strftime("%Y-%m-%d")
    g = (
        df.groupby(["product_id", "olist_category", "week_start"], as_index=False)
        .agg(units=("price", "size"), avg_price_brl=("price", "mean"), min_price_brl=("price", "min"), max_price_brl=("price", "max"))
    )
    g["avg_price_brl"] = g["avg_price_brl"].round(2)
    g.insert(1, "project_category", g["olist_category"].map(CATEGORY_MAP).fillna(""))
    return g


def main() -> pd.DataFrame:
    out = build()
    out.to_csv(OUT, index=False)
    print(f"wrote {OUT} ({len(out):,} rows, {out.product_id.nunique():,} products)")
    print(out[out.project_category != ""].groupby("project_category").agg(rows=("units", "size"), products=("product_id", "nunique")).sort_values("rows"))
    return out


if __name__ == "__main__":
    main()
