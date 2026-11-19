"""The canonical research panel: one row per unit x location x period.

Design: research/data-expansion/04-audit-and-integration.md, section 5.3. Every research loader
turns its source into this shape and calls `write()`. The live `collection/` pipeline is separate.

Rules that hold for every source:
- Price is per unit sold, in local nominal currency. A deflator may sit beside it; it is never
  applied in place.
- Duplicate keys are summed (revenue-weighted price), never dropped.
- Nothing is dropped for looking odd. Quality problems go into `qa_flags`; the estimator decides.

Layout: data/panel/source_id=<id>/year=<yyyy>/part-<tag>.parquet (local only, git-ignored).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
PANEL_DIR = ROOT / "data" / "panel"

KEY = ["source_id", "product_id", "store_id", "period_start", "period_days"]

REQUIRED = {
    "source_id": "string",
    "upstream_dataset": "string",
    "product_id": "string",
    "store_id": "string",        # nullable: chain, national or online series have none
    "region": "string",
    "country": "string",         # ISO 3166-1 alpha-2
    "period_start": "datetime64[ns]",
    "period_days": "int16",
    "price": "float64",
    "currency": "string",        # ISO 4217
    "price_basis": "string",
    "units": "float64",
    "units_basis": "string",
    "relation": "string",
}

OPTIONAL = {
    "brand": "string", "pack_size": "string", "uom": "string",
    "unit_cost": "float64", "cost_basis": "string",
    "list_price": "float64", "discount_pct": "float64",
    "promo_flag": "boolean", "promo_share": "float64", "promo_code": "string",
    "display": "float64", "feature": "float64",
    "stockout_flag": "boolean", "price_imputed": "boolean",
    "category_raw": "string", "category_canonical": "string", "industry_id": "string",
    "channel": "string", "cpi_deflator": "float64",
}

# Where units == 0 against a trailing mean of at least this many units, a zero has under a
# 1% chance under Poisson demand (exp(-4.6) ~= 0.010), so the shelf was probably empty.
STOCKOUT_MIN_TRAILING_MEAN = 4.6
STOCKOUT_WINDOW = 8
OUTLIER_Z = 5.0
# Scale floors for the robust z, in log points: 5 x 0.10 means a price must sit more than ~65%
# from the unit's median to be flagged; 5 x 0.25 means units more than ~3.5x off the median.
MIN_SCALE_LOG_PRICE = 0.10
MIN_SCALE_LOG_UNITS = 0.25


def conform(df: pd.DataFrame) -> pd.DataFrame:
    """Check required columns, cast types, and order columns. Raises ValueError on a bad frame."""
    missing = [c for c in REQUIRED if c not in df.columns]
    if missing:
        raise ValueError(f"panel frame is missing required columns {missing}")
    unknown = [c for c in df.columns if c not in REQUIRED and c not in OPTIONAL and c != "qa_flags"]
    if unknown:
        raise ValueError(f"panel frame has columns outside the schema {unknown}")
    out = df.copy()
    for col, dtype in {**REQUIRED, **OPTIONAL}.items():
        if col in out.columns:
            out[col] = out[col].astype(dtype)
    if not (out["price"] > 0).all():
        raise ValueError("price must be > 0 in the source's own unit (no USD floor)")
    if (out["units"] < 0).any():
        raise ValueError("units must be >= 0; returns belong in their own column, not as negative units")
    if not (out["period_days"] > 0).all():
        raise ValueError("period_days must be > 0")
    bad_cc = ~out["country"].str.fullmatch(r"[A-Z]{2}").fillna(False)
    if bad_cc.any():
        raise ValueError(f"country must be ISO alpha-2, got {sorted(out.loc[bad_cc, 'country'].unique())[:5]}")
    cols = [c for c in list(REQUIRED) + list(OPTIONAL) if c in out.columns]
    if "qa_flags" in out.columns:
        cols.append("qa_flags")
    return out[cols]


def sum_duplicates(df: pd.DataFrame) -> pd.DataFrame:
    """Collapse rows sharing KEY: units summed, price revenue-weighted. Other columns keep the first."""
    dup = df.duplicated(KEY, keep=False)
    if not dup.any():
        return df
    d = df[dup].copy()
    d["_rev"] = d["price"] * d["units"]
    agg = {c: "first" for c in d.columns if c not in KEY + ["units", "_rev", "price"]}
    g = d.groupby(KEY, dropna=False, as_index=False).agg({"units": "sum", "_rev": "sum", "price": "mean", **agg})
    sold = g["units"] > 0
    g.loc[sold, "price"] = g.loc[sold, "_rev"] / g.loc[sold, "units"]
    return pd.concat([df[~dup], g.drop(columns="_rev")], ignore_index=True)


def _robust_z(x: pd.Series, groups: list[pd.Series], min_scale: float) -> pd.Series:
    """Robust z within group. `min_scale` floors the MAD-based scale: retail prices are sticky, so a
    unit whose price almost never moves would otherwise score an ordinary promo cut as |z| > 5."""
    med = x.groupby(groups).transform("median")
    mad = (x - med).abs().groupby(groups).transform("median")
    return (x - med) / np.maximum(1.4826 * mad, min_scale)


def trailing_mean(x: pd.Series, groups: list[pd.Series], window: int, min_periods: int) -> pd.Series:
    """Mean of the previous `window` values within each group (current row excluded), vectorised.

    Rows must already be sorted by group then period. NaN where fewer than `min_periods` exist.
    """
    pos = x.groupby(groups).cumcount().to_numpy()
    v = x.to_numpy(dtype=float)
    cs = np.concatenate([[0.0], np.cumsum(v)])
    i = np.arange(len(v))
    n = np.minimum(pos, window)
    total = cs[i] - cs[i - n]
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(n >= min_periods, total / np.maximum(n, 1), np.nan)
    return pd.Series(mean, index=x.index)


def add_qa_flags(df: pd.DataFrame) -> pd.DataFrame:
    """Within-unit QA. Flags are added, never acted on. Expects rows sorted by unit then period."""
    unit = [df["product_id"], df["store_id"].fillna("")]
    flags: list[pd.Series] = []

    sold = df["units"] > 0
    lu = np.log(df["units"].where(sold))
    flags.append(_robust_z(lu, unit, MIN_SCALE_LOG_UNITS).abs().gt(OUTLIER_Z).fillna(False).rename("qty_spike_within_unit"))
    lp = np.log(df["price"])
    flags.append(_robust_z(lp, unit, MIN_SCALE_LOG_PRICE).abs().gt(OUTLIER_Z).rename("price_outlier_within_unit"))

    trailing = trailing_mean(df["units"], unit, STOCKOUT_WINDOW, STOCKOUT_WINDOW // 2)
    flags.append(((df["units"] == 0) & (trailing >= STOCKOUT_MIN_TRAILING_MEAN)).rename("possible_stockout"))

    if "price_imputed" in df.columns:
        flags.append(df["price_imputed"].fillna(False).astype(bool).rename("price_imputed"))

    names = np.array([f.name for f in flags], dtype=object)
    mat = np.column_stack([f.to_numpy(dtype=bool) for f in flags])
    out = df.copy()
    out["qa_flags"] = [list(names[row]) for row in mat]
    if "stockout_flag" not in out.columns:
        out["stockout_flag"] = flags[2].to_numpy()
    return out


def write(df: pd.DataFrame, source_id: str, tag: str, panel_dir: Path = PANEL_DIR) -> list[Path]:
    """Write one source's frame as year partitions, replacing earlier parts with the same tag."""
    if (df["source_id"] != source_id).any():
        raise ValueError("every row must carry the source_id it is written under")
    df = conform(sum_duplicates(df))
    root = panel_dir / f"source_id={source_id}"
    for old in root.glob(f"year=*/part-{tag}.parquet"):
        old.unlink()
    paths = []
    for year, part in df.groupby(df["period_start"].dt.year):
        d = root / f"year={int(year)}"
        d.mkdir(parents=True, exist_ok=True)
        p = d / f"part-{tag}.parquet"
        part.drop(columns="source_id").to_parquet(p, index=False)
        paths.append(p)
    return paths


def read(source_id: str, panel_dir: Path = PANEL_DIR, **filters) -> pd.DataFrame:
    root = panel_dir / f"source_id={source_id}"
    frames = [pd.read_parquet(p).assign(source_id=source_id) for p in sorted(root.glob("year=*/part-*.parquet"))]
    if not frames:
        return pd.DataFrame(columns=list(REQUIRED))
    df = pd.concat(frames, ignore_index=True)
    for col, val in filters.items():
        df = df[df[col] == val]
    return df
