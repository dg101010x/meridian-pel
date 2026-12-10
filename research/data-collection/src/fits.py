"""Run every research fit through the shared estimator and write fits.parquet (04, 5.5 step 1).

Two kinds of fit:
- known_answer: classic datasets with published elasticities. They keep the estimator honest
  and never become priors (Porter rail, Graddy fish, Stock-Watson cigarettes, bayesm OJ).
- prior_candidate: retail demand panels, with promotion controls where the source has them.
  Whether one may feed a prior is decided later by the gate, from the manifest.

    python -m src.fits            # writes data/fits/<run_id>/fits.parquet and prints a table

Local data only; a source whose files are missing is skipped and reported.
"""

from __future__ import annotations

import datetime as dt
import glob
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np
import pandas as pd

from . import manifest as mf
from .estimate import Spec, fit

ROOT = Path(__file__).resolve().parent.parent
CSV = ROOT / "data" / "csv"
PANEL = ROOT / "data" / "panel"
FITS_DIR = ROOT / "data" / "fits"


@dataclass(frozen=True)
class FitPlan:
    name: str
    source_id: str
    purpose: str                    # known_answer | prior_candidate
    load: Callable[[], pd.DataFrame]
    spec: Spec
    category: str | None = None
    level: str = "category"         # category | brand | market
    expected: tuple[float, float] | None = None   # published range, known_answer only
    reference: str = ""


# ---- loaders: each returns a frame with the columns its Spec names -------------

def porter_rail() -> pd.DataFrame:
    d = pd.read_csv(CSV / "collected/rail_freight_cartel.csv")
    return d.assign(lq=np.log(d.quantity), lp=np.log(d.price), ice=(d.ice == "yes").astype(float),
                    cartel=(d.cartel == "yes").astype(float))


def graddy_fish() -> pd.DataFrame:
    return pd.read_csv(CSV / "fish_prices.csv")


def stock_watson_1995() -> pd.DataFrame:
    d = pd.read_csv(CSV / "reference/aer_cigarettessw.csv")
    d = d[d.year == 1995]
    return d.assign(
        lpacks=np.log(d.packs), lrprice=np.log(d.price / d.cpi),
        lrincome=np.log(d.income / d.population / d.cpi),
        salestax=(d.taxs - d.tax) / d.cpi, cigtax=d.tax / d.cpi,
    )


def bayesm_oj() -> pd.DataFrame:
    d = pd.read_csv(CSV / "dominicks_orange_juice.csv")
    own = d.to_numpy()[np.arange(len(d)), d.columns.get_indexer([f"price{b}" for b in d.brand])]
    return d.assign(lp=np.log(own.astype(float)))


def dominicks_store(code: str) -> Callable[[], pd.DataFrame]:
    def load() -> pd.DataFrame:
        cols = ["product_id", "store_id", "period_start", "price", "units", "promo_flag", "price_imputed"]
        parts = glob.glob(str(PANEL / f"source_id=dominicks_store_movement/year=*/part-{code}.parquet"))
        if not parts:
            raise FileNotFoundError(f"no panel parts for {code}")
        d = pd.concat([pd.read_parquet(p, columns=cols) for p in parts], ignore_index=True)
        d = d[(d.units > 0) & ~d.price_imputed]
        return d.assign(ly=np.log(d.units), lp=np.log(d.price), promo=d.promo_flag.astype(float))
    return load


def bayesm_tuna() -> pd.DataFrame:
    d = pd.read_csv(CSV / "tuna_store_weeks.csv")
    long = pd.concat([
        pd.DataFrame({"week": d.WEEK, "brand": b, "ly": np.log(d[f"MOVE{b}"]), "lp": d[f"LPRICE{b}"],
                      "promo": d[f"NSALE{b}"]})
        for b in range(1, 8)
    ])
    return long


def bayesm_cheese() -> pd.DataFrame:
    d = pd.read_csv(CSV / "cheese.csv")
    return d.assign(week=d.groupby("RETAILER").cumcount(), ly=np.log(d.VOLUME), lp=np.log(d.PRICE))


def priceindices(name: str, product: str) -> Callable[[], pd.DataFrame]:
    def load() -> pd.DataFrame:
        d = pd.read_csv(CSV / f"collected/{name}.csv")
        d = d[(d.prices > 0) & (d.quantities > 0)]
        if name == "poland_milk_daily":  # daily rows: roll up to product x outlet x month
            d = d.assign(time=pd.to_datetime(d.time).dt.to_period("M").astype(str), rev=d.prices * d.quantities)
            d = d.groupby([product, "retID", "time"], as_index=False).agg(quantities=("quantities", "sum"),
                                                                            rev=("rev", "sum"))
            d["prices"] = d.rev / d.quantities
        return d.assign(ly=np.log(d.quantities), lp=np.log(d.prices))
    return load


def zenodo_rsm() -> pd.DataFrame:
    d = pd.read_csv(CSV / "collected/poland_rsm.csv")
    d = d[(d.prices > 0) & (d.quantities > 0)]
    return d.assign(ly=np.log(d.quantities), lp=np.log(d.prices), product=d.EAN_code.astype(str))


def avocado() -> pd.DataFrame:
    d = pd.read_csv(CSV / "collected/avocados_california.csv")
    m = pd.to_datetime(d.Date).dt.month
    return d.assign(ly=np.log(d.TotalVolume), lp=np.log(d.AveragePrice), month=m)


# ---- the plan -----------------------------------------------------------------

UNIT_WEEK = (("product_id", "store_id"), ("store_id", "period_start"))

PLANS: list[FitPlan] = [
    FitPlan("porter_rail_iv", "aer_cartelstability", "known_answer", porter_rail,
            Spec(y="lq", x="lp", controls=("ice",), fe=(("season",),), instruments=("cartel",)),
            level="market", expected=(-1.1, -0.65), reference="Porter (1983); AER ivreg example about -0.87"),
    FitPlan("graddy_fish_iv", "wooldridge_fish", "known_answer", graddy_fish,
            Spec(y="ltotqty", x="lavgprc", controls=("mon", "tues", "wed", "thurs"), instruments=("wave2", "wave3")),
            level="market", expected=(-1.3, -0.6), reference="Graddy (1995, 2006): about -0.8 to -1.1"),
    FitPlan("stock_watson_cigarettes_iv", "rdatasets_aer_cigarettessw", "known_answer", stock_watson_1995,
            Spec(y="lpacks", x="lrprice", controls=("lrincome",), instruments=("salestax", "cigtax")),
            level="market", expected=(-1.5, -0.9), reference="Stock and Watson ch. 12, 1995 cross-section: about -1.2"),
    FitPlan("bayesm_oj_store_brand_fe", "bayesm_orange_juice", "known_answer", bayesm_oj,
            Spec(y="logmove", x="lp", fe=(("store", "brand"),), cluster=("store", "brand")),
            level="brand", expected=(-3.4, -2.8), reference="Dominick's OJ with store x brand FE: about -3.1"),

    FitPlan("bayesm_oj_promo", "bayesm_orange_juice", "prior_candidate", bayesm_oj,
            Spec(y="logmove", x="lp", controls=("deal", "feat"), fe=(("store", "brand"), ("store", "week")),
                 cluster=("store", "brand")),
            category="grocery/orange_juice", level="brand"),
    FitPlan("bayesm_tuna_promo", "bayesm_tuna", "prior_candidate", bayesm_tuna,
            Spec(y="ly", x="lp", controls=("promo",), fe=(("brand",), ("week",)), cluster=("brand",)),
            category="grocery/canned_tuna", level="brand"),
    FitPlan("bayesm_cheese_display", "bayesm_cheese", "prior_candidate", bayesm_cheese,
            Spec(y="ly", x="lp", controls=("DISP",), fe=(("RETAILER",), ("week",)), cluster=("RETAILER",)),
            category="grocery/cheese"),
    FitPlan("priceindices_milk", "priceindices_milk", "prior_candidate", priceindices("poland_milk_daily", "codeIN"),
            Spec(y="ly", x="lp", fe=(("codeIN", "retID"), ("time",)), cluster=("codeIN",)), category="grocery/dairy"),
    FitPlan("priceindices_coffee", "priceindices_coffee", "prior_candidate", priceindices("poland_coffee", "prodID"),
            Spec(y="ly", x="lp", fe=(("prodID", "retID"), ("time",)), cluster=("prodID",)), category="grocery/coffee"),
    FitPlan("priceindices_sugar", "priceindices_sugar", "prior_candidate", priceindices("poland_sugar", "prodID"),
            Spec(y="ly", x="lp", fe=(("prodID", "retID"), ("time",)), cluster=("prodID",)), category="grocery/sugar"),
    FitPlan("zenodo_rsm", "zenodo_rsm", "prior_candidate", zenodo_rsm,
            Spec(y="ly", x="lp", fe=(("product", "retID"), ("time",)), cluster=("product",)), category="grocery/mixed"),
    FitPlan("avocado_month_fe", "causaldata_avocado", "prior_candidate", avocado,
            Spec(y="ly", x="lp", fe=(("month",),)), category="grocery/produce", level="market"),
] + [
    FitPlan(f"dominicks_store_{code}_promo", "dominicks_store_movement", "prior_candidate", dominicks_store(code),
            Spec(y="ly", x="lp", controls=("promo",), fe=UNIT_WEEK, cluster=("product_id",)),
            category=f"personal_care/{cat}")
    for code, cat in [("wsha", "shampoo"), ("wsoa", "soap"), ("wtbr", "toothbrushes"),
                      ("wtpa", "toothpaste"), ("wgro", "grooming_aids")]
]


def run_plan(plan: FitPlan, sources: dict) -> dict:
    df = plan.load()
    r = fit(df, plan.spec)
    s = sources[plan.source_id]
    lo, hi = r.ci
    unit_cols = plan.spec.cluster or ()
    return {
        "fit_name": plan.name, "source_id": plan.source_id, "upstream_dataset": s["upstream_dataset"],
        "purpose": plan.purpose, "category_canonical": plan.category, "level": plan.level,
        "relation": s["relation"], "estimate": r.estimate, "se": r.se, "ci_low": lo, "ci_high": hi,
        "n_obs": r.n_obs, "n_units": int(df.groupby(list(unit_cols)).ngroups) if unit_cols else r.n_obs,
        "n_clusters": r.n_clusters if plan.spec.cluster else None,
        "promo_controlled": any(c in plan.spec.controls for c in ("promo", "deal", "feat", "DISP")),
        "identification": plan.spec.identification, "first_stage_f": r.first_stage_f,
        "spec_hash": plan.spec.hash(), "redistribution_class": s["redistribution_class"],
        "expected_low": plan.expected[0] if plan.expected else None,
        "expected_high": plan.expected[1] if plan.expected else None, "reference": plan.reference,
    }


def _code_sha() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    except Exception:  # noqa: BLE001
        return "unknown"


def main(argv: list[str] | None = None) -> pd.DataFrame:
    only = set(argv or [])
    sources = {s["source_id"]: s for s in mf.load()["sources"]}
    rows, skipped = [], []
    for plan in PLANS:
        if only and plan.name not in only:
            continue
        try:
            rows.append(run_plan(plan, sources))
        except FileNotFoundError as exc:
            skipped.append(f"{plan.name}: {exc}")
    fits = pd.DataFrame(rows)
    run_id = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + _code_sha()
    out = FITS_DIR / run_id
    out.mkdir(parents=True, exist_ok=True)
    fits.assign(run_id=run_id).to_parquet(out / "fits.parquet", index=False)
    show = fits[["fit_name", "estimate", "se", "n_obs", "n_clusters", "identification", "expected_low", "expected_high"]]
    print(show.to_string(index=False, float_format=lambda v: f"{v:.3f}"))
    for line in skipped:
        print("skipped", line)
    print(f"wrote {out / 'fits.parquet'}")
    return fits


if __name__ == "__main__":
    main(sys.argv[1:])
