"""Known-truth tests for the shared estimator: simulated data where the answer is set in advance."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.estimate import Spec, absorb, fit

TRUE = -1.5


def panel(rng, units=60, weeks=40, endogenous=0.0, cluster_shock=0.0):
    """Unit and week effects that correlate with price, so a fit without FE is biased."""
    u = np.repeat(np.arange(units), weeks)
    w = np.tile(np.arange(weeks), units)
    a_u = rng.normal(0, 1, units)[u]
    a_w = rng.normal(0, 0.5, weeks)[w]
    z = rng.normal(0, 0.2, len(u))
    demand_shock = rng.normal(0, 0.3, len(u)) + cluster_shock * rng.normal(0, 1, units)[u]
    lp = 0.5 * a_u + 0.4 * a_w + z + endogenous * demand_shock
    promo = (rng.random(len(u)) < 0.15).astype(float)
    ly = 3 + TRUE * lp + 0.4 * promo + a_u + a_w + demand_shock
    return pd.DataFrame({"unit": u, "week": w, "ly": ly, "lp": lp, "promo": promo, "z": z})


def test_absorb_matches_dummy_regression():
    rng = np.random.default_rng(0)
    df = panel(rng, units=8, weeks=6)
    D = pd.get_dummies(df[["unit", "week"]].astype(str), drop_first=True).to_numpy(float)
    A = np.column_stack([np.ones(len(df)), df[["lp", "promo"]].to_numpy(), D])
    b_dummy = np.linalg.lstsq(A, df["ly"].to_numpy(), rcond=None)[0][1]
    r = fit(df, Spec(y="ly", x="lp", controls=("promo",), fe=(("unit",), ("week",))))
    assert r.estimate == pytest.approx(b_dummy, abs=1e-8)


def test_two_way_fe_recovers_truth_and_pooled_ols_does_not():
    rng = np.random.default_rng(1)
    df = panel(rng)
    fe = fit(df, Spec(y="ly", x="lp", controls=("promo",), fe=(("unit",), ("week",)), cluster=("unit",)))
    pooled = fit(df, Spec(y="ly", x="lp", controls=("promo",)))
    assert abs(fe.estimate - TRUE) < 3 * fe.se
    assert abs(pooled.estimate - TRUE) > 0.3
    assert fe.coef["promo"] == pytest.approx(0.4, abs=0.1)


def test_iv_removes_simultaneity_bias():
    rng = np.random.default_rng(2)
    df = panel(rng, units=80, endogenous=1.5)
    ols = fit(df, Spec(y="ly", x="lp", fe=(("unit",), ("week",)), cluster=("unit",)))
    iv = fit(df, Spec(y="ly", x="lp", fe=(("unit",), ("week",)), instruments=("z",), cluster=("unit",)))
    assert ols.estimate > TRUE + 0.3          # demand shocks raise price, pulling OLS toward zero
    assert abs(iv.estimate - TRUE) < 3 * iv.se
    assert iv.first_stage_f > 100


def test_cluster_se_covers_truth_about_95_percent():
    rng = np.random.default_rng(3)
    hits = []
    for _ in range(200):
        df = panel(rng, units=40, weeks=20, cluster_shock=0.5)
        r = fit(df, Spec(y="ly", x="lp", fe=(("unit",), ("week",)), cluster=("unit",)))
        lo, hi = r.ci
        hits.append(lo <= TRUE <= hi)
    assert 0.90 <= np.mean(hits) <= 0.99


def test_absorb_reports_non_convergence():
    rng = np.random.default_rng(4)
    g1 = rng.integers(0, 50, 500)
    g2 = rng.integers(0, 50, 500)
    with pytest.raises(RuntimeError, match="did not converge"):
        absorb(rng.normal(size=(500, 1)), [g1, g2], tol=1e-300, max_iter=2)
