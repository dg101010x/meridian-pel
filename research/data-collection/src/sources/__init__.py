"""Explicit registry of the research data loaders.

Every source that has a fetcher on this branch is listed here by `source_id`, the same id
`manifest/sources.yaml` uses. Nothing is inferred from file names (audit item M2): a source
either has an entry here or it is local-only (copied from earlier work, `loader: null` in
the manifest). tests/test_manifest.py checks that this table and the manifest agree.

    python -m src.sources                  # list registered sources
    python -m src.sources fetch <id> ...   # run the loaders for those sources
    python -m src.sources new <id>         # scaffold a new loader, registry entry and manifest stub

New loaders fetch through `src/sources/_fetch.py` and write through `src/panel.py`.
"""

from __future__ import annotations

import importlib
import sys
from dataclasses import dataclass, field
from typing import Callable


@dataclass(frozen=True)
class Loader:
    """Where a source's fetcher lives, plus the arguments that narrow a family loader to it."""

    target: str  # "module:function", matching the manifest's `loader` field
    kwargs: dict = field(default_factory=dict)

    def resolve(self) -> Callable:
        module, _, func = self.target.partition(":")
        return getattr(importlib.import_module(module), func)


def _rd(package: str, item: str) -> tuple[str, Loader]:
    filename = f"{package.lower()}_{item.lower()}.csv"
    return (f"rdatasets_{package.lower()}_{item.lower()}",
            Loader("src.open_data:download_rdatasets", {"only": {filename}}))


def _bayesm(source_id: str, *filenames: str) -> tuple[str, Loader]:
    return source_id, Loader("src.open_data:download_bayesm_marketing", {"only": set(filenames)})


REGISTRY: dict[str, Loader] = dict([
    ("eia_electricity", Loader("src.open_data:download_eia_electricity")),
    ("bls_average_prices", Loader("src.open_data:download_bls_average_prices")),
    ("faostat_commodity_panel", Loader("src.open_data:download_faostat_commodity_panel")),
    ("olist", Loader("src.olist:main")),
    ("dominicks_personal_care", Loader("src.dominicks_categories:main")),
    ("dominicks_store_movement", Loader("src.sources.dominicks_store:main")),
    _bayesm("bayesm_orange_juice", "dominicks_orange_juice.csv"),
    _bayesm("bayesm_store_demographics", "dominicks_store_demographics.csv"),
    _bayesm("bayesm_cheese", "cheese.csv"),
    _bayesm("bayesm_tuna", "tuna_store_weeks.csv"),
    _bayesm("bayesm_margarine", "margarine_choice_price.csv", "margarine_demographics.csv"),
    _bayesm("bayesm_scotch", "scotch_brand_choice.csv"),
    _rd("Ecdat", "Cigar"),
    _rd("AER", "CigarettesSW"),
    _rd("Ecdat", "Cigarette"),
    _rd("AER", "Journals"),
    _rd("wooldridge", "airfare"),
    _rd("gt", "pizzaplace"),
    _rd("Ecdat", "Orange"),
    _rd("AER", "FrozenJuice"),
    _rd("Ecdat", "BudgetFood"),
    _rd("Ecdat", "Tobacco"),
    _rd("Ecdat", "Tuna"),
    _rd("Ecdat", "Ketchup"),
    _rd("Ecdat", "Cracker"),
    _rd("Ecdat", "Catsup"),
    _rd("Ecdat", "Yogurt"),
    _rd("Ecdat", "Computers"),
    _rd("Ecdat", "Clothing"),
    _rd("ggplot2", "diamonds"),
    _rd("tsibbledata", "vic_elec"),
    _rd("tsibbledata", "aus_retail"),
    _rd("Ecdat", "Fishing"),
    _rd("Ecdat", "Train"),
    _rd("Ecdat", "Mode"),
    _rd("AER", "DutchAdvert"),
    _rd("plm", "Produc"),
    ("brazil_supermarkets_parana", Loader("src.sources.brazil_supermarkets_parana:main")),
    # -- new sources are inserted above this line by `python -m src.sources new` --
])


def fetch(source_id: str, force: bool = False):
    """Run the registered loader for one source. Raises KeyError for local-only sources."""
    if source_id not in REGISTRY:
        raise KeyError(f"{source_id!r} has no registered loader (local-only or unknown)")
    loader = REGISTRY[source_id]
    fn = loader.resolve()
    kwargs = dict(loader.kwargs)
    if "force" in fn.__code__.co_varnames[: fn.__code__.co_argcount]:
        kwargs["force"] = force
    return fn(**kwargs)


def main(argv: list[str]) -> int:
    if argv[:1] == ["new"]:
        import argparse

        from .scaffold import new_source

        p = argparse.ArgumentParser(prog="python -m src.sources new")
        p.add_argument("source_id")
        p.add_argument("--title", default="")
        p.add_argument("--url", default="TODO")
        a = p.parse_args(argv[1:])
        path = new_source(a.source_id, a.title, a.url)
        print(f"created {path.relative_to(path.parents[2])}, registered it, and appended a manifest stub.\n"
              f"Next: read the licence, fill the TODOs in both files, then\n"
              f"  python -m src.sources fetch {a.source_id}\n"
              f"  python -m src.manifest refresh && python -m pytest tests")
        return 0
    if argv[:1] == ["fetch"]:
        for sid in argv[1:]:
            print(f"fetching {sid} ...")
            fetch(sid)
        return 0
    for sid, loader in REGISTRY.items():
        print(f"{sid:40s} {loader.target}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
