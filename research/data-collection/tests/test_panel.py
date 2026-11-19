"""Canonical panel rules and the store-level Dominick's loader, on small synthetic data."""

from __future__ import annotations

import zipfile

import numpy as np
import pandas as pd
import pytest

from src import panel
from src.sources import dominicks_store as ds


def _frame(**over) -> pd.DataFrame:
    n = over.pop("n", 4)
    base = dict(
        source_id="t", upstream_dataset="t", product_id="p1", store_id="s1", region="US-IL", country="US",
        period_start=pd.date_range("2020-01-06", periods=n, freq="7D"), period_days=7,
        price=[1.0] * n, currency="USD", price_basis="shelf_price_per_unit", units=[5.0] * n,
        units_basis="units_sold", relation="demand",
    )
    base.update(over)
    return pd.DataFrame(base)


def test_conform_rejects_bad_rows():
    with pytest.raises(ValueError, match="missing required"):
        panel.conform(_frame().drop(columns="currency"))
    with pytest.raises(ValueError, match="price must be > 0"):
        panel.conform(_frame(price=[1.0, 0.0, 1.0, 1.0]))
    with pytest.raises(ValueError, match="units must be >= 0"):
        panel.conform(_frame(units=[1.0, -2.0, 1.0, 1.0]))
    with pytest.raises(ValueError, match="ISO alpha-2"):
        panel.conform(_frame(country="USA"))
    with pytest.raises(ValueError, match="outside the schema"):
        panel.conform(_frame().assign(price_usd=1.0))


def test_duplicates_are_summed_with_revenue_weighted_price():
    df = _frame(n=1)
    dup = pd.concat([df, df.assign(price=3.0, units=15.0)], ignore_index=True)
    out = panel.sum_duplicates(dup)
    assert len(out) == 1
    assert out["units"].iloc[0] == 20.0
    assert out["price"].iloc[0] == pytest.approx((1 * 5 + 3 * 15) / 20)


def test_trailing_mean_resets_at_unit_boundary():
    x = pd.Series([1, 2, 3, 4, 5, 10, 20, 30.0])
    g = [pd.Series(list("aaaaabbb"))]
    got = panel.trailing_mean(x, g, window=3, min_periods=1).tolist()
    assert np.isnan(got[0]) and np.isnan(got[5])
    assert got[1:5] == [1.0, 1.5, 2.0, 3.0]
    assert got[6:] == [10.0, 15.0]


def test_qa_flags_stockout_and_sticky_price_promo():
    units = [10.0] * 8 + [0.0] + [10.0] * 3
    price = [2.0] * 10 + [1.6, 2.0]  # a 20% promo cut on a price that otherwise never moves
    out = panel.add_qa_flags(_frame(n=12, units=units, price=price))
    assert "possible_stockout" in out["qa_flags"].iloc[8]
    assert out["stockout_flag"].iloc[8]
    assert not any("price_outlier_within_unit" in f for f in out["qa_flags"])


def test_write_and_read_round_trip(tmp_path):
    df = _frame(period_start=pd.to_datetime(["2019-12-23", "2019-12-30", "2020-01-06", "2020-01-13"]))
    paths = panel.write(df, "t", tag="x", panel_dir=tmp_path)
    assert sorted(p.parent.name for p in paths) == ["year=2019", "year=2020"]
    back = panel.read("t", panel_dir=tmp_path)
    assert len(back) == 4 and set(back["source_id"]) == {"t"}
    panel.write(df.iloc[:1], "t", tag="x", panel_dir=tmp_path)  # same tag replaces old parts
    assert len(panel.read("t", panel_dir=tmp_path)) == 1


@pytest.fixture
def fake_kilts(tmp_path, monkeypatch):
    """One UPC in one store over seven weeks, written like a Kilts movement file."""
    rows = pd.DataFrame({
        "UPC": 111, "STORE": 5, "WEEK": [1, 2, 3, 4, 5, 6, 7],
        "MOVE": [0, 4, 0, 6, 3, 0, 0],
        "QTY": [1, 1, 1, 2, 1, 1, 1],
        "PRICE": [0, 2.00, 0, 3.00, 1.50, 0, 0],
        "SALE": ["", "", "", "", "B", "", ""],
        "PROFIT": [0, 25.0, 0, 20.0, -10.0, 0, 0],
        "OK": [1, 1, 1, 1, 1, 1, 0],
    })
    z = tmp_path / "wsoa.zip"
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("wsoa.csv", rows.to_csv(index=False))
    monkeypatch.setattr(ds, "CATS_DIR", tmp_path)
    monkeypatch.setattr(ds, "_fetch", lambda url, dest: None)
    monkeypatch.setattr(ds, "load_upc", lambda code: pd.DataFrame({"UPC": [111], "DESCRIP": ["X"], "SIZE": ["4 OZ"]}))


def test_dominicks_store_rows(fake_kilts):
    df, st = ds.load_category("wsoa")
    # week 1 is before the first sale, week 7 is OK = 0, week 6 is after the last sale
    assert st["dropped_not_ok"] == 1
    assert st["dropped_zero_outside_active_span"] == 2
    assert df["period_start"].tolist() == list(pd.date_range("1989-09-21", periods=4, freq="7D"))
    assert df["units"].tolist() == [4, 0, 6, 3]
    # week 3 had no sale: price carried from week 2 and marked; week 4 is a 2-pack at $3.00
    assert df["price"].tolist() == [2.00, 2.00, 1.50, 1.50]
    assert df["price_imputed"].tolist() == [False, True, False, False]
    assert df["unit_cost"].iloc[0] == pytest.approx(1.50)
    assert np.isnan(df["unit_cost"].iloc[1])
    assert df["promo_code"].iloc[3] == "B" and df["promo_flag"].tolist() == [False, False, False, True]
    assert "negative_margin" in df["qa_flags"].iloc[3]
    assert set(df["store_id"]) == {"5"} and set(df["pack_size"]) == {"4 OZ"}
    panel.conform(df)  # passes the shared schema
