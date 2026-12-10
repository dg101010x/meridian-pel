"""Known-answer tests (04, 5.5 step 6): the shared estimator must reproduce published results.

These read the local research data, so they skip where it has not been fetched (for example in CI).
"""

from __future__ import annotations

import pytest

from src import fits, manifest as mf

KNOWN = [p for p in fits.PLANS if p.purpose == "known_answer"]
SOURCES = {s["source_id"]: s for s in mf.load()["sources"]}


@pytest.mark.parametrize("plan", KNOWN, ids=[p.name for p in KNOWN])
def test_known_answer(plan):
    try:
        row = fits.run_plan(plan, SOURCES)
    except FileNotFoundError:
        pytest.skip(f"local data for {plan.source_id} not fetched")
    lo, hi = plan.expected
    assert lo <= row["estimate"] <= hi, f"{plan.name}: {row['estimate']:.3f} outside {plan.expected} ({plan.reference})"
    if plan.spec.instruments:
        assert row["first_stage_f"] > 10, f"{plan.name}: weak instrument (F = {row['first_stage_f']:.1f})"


def test_every_plan_names_a_manifest_source():
    assert sorted({p.source_id for p in fits.PLANS} - set(SOURCES)) == []


def test_plan_names_are_unique():
    names = [p.name for p in fits.PLANS]
    assert len(names) == len(set(names))


def test_known_answer_plans_carry_a_range_and_reference():
    for p in KNOWN:
        assert p.expected and p.expected[0] < p.expected[1] and p.reference, p.name
