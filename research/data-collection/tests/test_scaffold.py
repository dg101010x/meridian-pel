"""`python -m src.sources new` produces a loader, registry entry and manifest stub that pass the
manifest rules, and the template's to_panel shape is accepted by the panel writer."""

from __future__ import annotations

import importlib.util
import shutil

import pandas as pd
import pytest

from src import manifest as mf
from src import panel
from src.sources import scaffold


@pytest.fixture
def workspace(tmp_path):
    src = tmp_path / "sources"
    src.mkdir()
    for name in ("__init__.py", "_template.py"):
        shutil.copy(scaffold.SRC / name, src / name)
    man = tmp_path / "sources.yaml"
    shutil.copy(mf.MANIFEST, man)
    return src, man


def test_new_source_is_wired_and_valid(workspace):
    src, man = workspace
    path = scaffold.new_source("example_shop", "Example shop", "https://example.org", src_dir=src,
                               manifest_path=man)
    assert path.exists() and "__SOURCE_ID__" not in path.read_text()
    assert '("example_shop", Loader("src.sources.example_shop:main"))' in (src / "__init__.py").read_text()

    m = mf.load(man)
    assert mf.problems(m) == []
    entry = next(s for s in m["sources"] if s["source_id"] == "example_shop")
    assert entry["redistribution_class"] == "C" and entry["prior_eligible"] is False
    assert any(k["blocking"] for k in entry["known_issues"])
    # Header comments survive the append.
    assert man.read_text().startswith("# Research data manifest")


def test_new_source_refuses_duplicates_and_bad_ids(workspace):
    src, man = workspace
    with pytest.raises(ValueError):
        scaffold.new_source("Bad-Id", src_dir=src, manifest_path=man)
    with pytest.raises(ValueError):
        scaffold.new_source("olist", src_dir=src, manifest_path=man)
    scaffold.new_source("example_shop", src_dir=src, manifest_path=man)
    with pytest.raises(FileExistsError):
        scaffold.new_source("example_shop", src_dir=src, manifest_path=man)


def test_stub_cannot_be_flipped_to_prior_without_review(workspace):
    src, man = workspace
    scaffold.new_source("example_shop", src_dir=src, manifest_path=man)
    m = mf.load(man)
    entry = next(s for s in m["sources"] if s["source_id"] == "example_shop")
    entry["prior_eligible"] = True
    assert any("example_shop" in p for p in mf.problems(m))


def test_registry_has_scaffold_marker():
    assert scaffold.MARKER in (scaffold.SRC / "__init__.py").read_text()


def test_template_to_panel_writes(tmp_path):
    spec = importlib.util.spec_from_file_location("src.sources._template", scaffold.SRC / "_template.py")
    tpl = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tpl)
    raw = pd.DataFrame({
        "TODO_product": ["a", "a", "b"],
        "TODO_date": ["2025-01-01", "2025-01-02", "2025-01-01"],
        "TODO_price": [2.5, 2.0, 1.0],
        "TODO_units": [3, 5, 0],
    })
    df = tpl.to_panel(raw)
    df["region"], df["country"] = "US-IA", "US"
    paths = panel.write(df, tpl.SOURCE_ID, tag="t", panel_dir=tmp_path)
    assert len(paths) == 1
    assert len(panel.read(tpl.SOURCE_ID, panel_dir=tmp_path)) == 3


def test_brazil_to_panel_handles_returns_and_filled_days():
    from src.sources import brazil_supermarkets_parana as b
    raw = pd.DataFrame({
        "Date": ["2020-01-01", "2020-01-02", "2020-01-03", "2020-01-04"],
        "Quantity": [3.0, 0.0, -2.0, 1.5],
        "UnitValue": [5.0, 5.0, -5.0, 4.5],
        "OnPromotion": [1, 0, 0, 0],
        "Product cost": [3.0, 3.0, 3.0, 3.0],
        "Holiday": [0, 0, 0, 0],
        "store": "market_1", "ean": "789", "cat": "3",
    })
    df = b.to_panel(raw)
    assert len(df) == 3 and (df["units"] >= 0).all()
    assert df["price_imputed"].tolist() == [False, True, False]
    assert df["promo_flag"].iloc[0] == True and pd.isna(df["promo_flag"].iloc[1])
    panel.conform(df)
