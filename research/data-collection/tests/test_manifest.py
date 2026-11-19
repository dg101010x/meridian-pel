"""The manifest and the loader registry must agree, and the prior-gate rules must hold."""

from __future__ import annotations

import copy

import pytest

from src import manifest as mf
from src.sources import REGISTRY


@pytest.fixture(scope="module")
def manifest():
    return mf.load()


def test_manifest_has_no_rule_violations(manifest):
    assert mf.problems(manifest) == []


def test_every_registered_loader_has_a_manifest_entry(manifest):
    by_id = {s["source_id"]: s for s in manifest["sources"]}
    missing = sorted(set(REGISTRY) - set(by_id))
    assert missing == [], f"registered but not in sources.yaml: {missing}"
    for sid, loader in REGISTRY.items():
        assert by_id[sid]["loader"] == loader.target, sid


def test_manifest_loaders_are_registered(manifest):
    declared = {s["source_id"] for s in manifest["sources"] if s["loader"]}
    assert sorted(declared - set(REGISTRY)) == []


def test_registered_loaders_resolve():
    for sid, loader in REGISTRY.items():
        assert callable(loader.resolve()), sid


def test_family_filters_name_real_files(manifest):
    """A registry `only` filter must name exactly the files the manifest lists for that source."""
    by_id = {s["source_id"]: s for s in manifest["sources"]}
    for sid, loader in REGISTRY.items():
        if "only" in loader.kwargs:
            names = {f["path"].rsplit("/", 1)[-1] for f in by_id[sid]["files"]}
            assert names == loader.kwargs["only"], sid


def test_no_panel_partition_without_a_manifest_entry(manifest):
    panel = mf.DATA / "panel"
    ids = {s["source_id"] for s in manifest["sources"]}
    if panel.exists():
        found = {p.name.split("=", 1)[1] for p in panel.glob("source_id=*")}
        assert sorted(found - ids) == []


@pytest.mark.parametrize("patch, message", [
    ({"redistribution_class": "C"}, "class C"),
    ({"relation": "supply"}, "relation 'supply'"),
    ({"known_issues": [{"id": "X", "blocking": True, "note": ""}]}, "blocking"),
])
def test_gate_rejects_ineligible_priors(manifest, patch, message):
    bad = copy.deepcopy(manifest)
    entry = next(s for s in bad["sources"] if s["prior_eligible"])
    entry.update(patch)
    assert any(message in p for p in mf.problems(bad))


def test_duplicate_ids_and_paths_are_caught(manifest):
    bad = copy.deepcopy(manifest)
    bad["sources"].append(copy.deepcopy(bad["sources"][0]))
    found = mf.problems(bad)
    assert any("duplicate source_id" in p for p in found)
    assert any("listed by two sources" in p for p in found)
