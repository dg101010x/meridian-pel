"""`python -m src.sources new <source_id> [--title "..."] [--url ...]`: wire up a new source.

Three edits, all of which tests/test_manifest.py checks agree:
1. src/sources/<source_id>.py, copied from _template.py
2. a REGISTRY entry in src/sources/__init__.py, inserted above the scaffold marker
3. a manifest stub appended to manifest/sources.yaml

The stub is deliberately conservative: class C, commercial use unclear, a blocking
`licence_unreviewed` issue, not prior-eligible. Loosen it only after reading the licence.
"""

from __future__ import annotations

import re
from pathlib import Path

import yaml

SRC = Path(__file__).resolve().parent
ROOT = SRC.parent.parent
MARKER = "    # -- new sources are inserted above this line by `python -m src.sources new` --"
ID_RE = re.compile(r"[a-z][a-z0-9_]{2,63}")


def stub(source_id: str, title: str, url: str) -> dict:
    return {
        "source_id": source_id,
        "title": title,
        "upstream_dataset": source_id,
        "url": url,
        "retrieved_at": None,
        "files": [{"path": f"panel/source_id={source_id}"}],
        "loader": f"src.sources.{source_id}:main",
        "loader_sha": None,
        "licence_spdx": "NOASSERTION",
        "licence_url": url,
        "attribution": "TODO",
        "commercial_use": "unclear",
        "redistribution_class": "C",
        "relation": "demand",
        "unit_of_observation": "TODO",
        "granularity": "TODO",
        "date_range": "TODO",
        "geography": "TODO",
        "currency": "TODO",
        "promo_observed": False,
        "cost_observed": False,
        "known_issues": [{"id": "licence_unreviewed", "blocking": True,
                          "note": "Licence and terms not yet read; keep local and out of priors."}],
        "prior_eligible": False,
        "prior_reason": "New source: licence not yet reviewed.",
    }


def new_source(source_id: str, title: str = "", url: str = "TODO", *, src_dir: Path = SRC,
               manifest_path: Path = ROOT / "manifest" / "sources.yaml") -> Path:
    if not ID_RE.fullmatch(source_id):
        raise ValueError(f"source_id {source_id!r} must be snake_case, 3-64 chars, starting with a letter")
    module = src_dir / f"{source_id}.py"
    if module.exists():
        raise FileExistsError(module)
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    if any(s["source_id"] == source_id for s in manifest["sources"]):
        raise ValueError(f"{source_id} is already in {manifest_path.name}")
    init = src_dir / "__init__.py"
    init_text = init.read_text(encoding="utf-8")
    if MARKER not in init_text:
        raise RuntimeError(f"scaffold marker not found in {init}")

    title = title or source_id.replace("_", " ").title()
    template = (src_dir / "_template.py").read_text(encoding="utf-8")
    module.write_text(template.replace("__SOURCE_ID__", source_id).replace("__TITLE__", title)
                      .replace('"""TEMPLATE for a new research source.', '"""'), encoding="utf-8")

    entry = f'    ("{source_id}", Loader("src.sources.{source_id}:main")),\n'
    init.write_text(init_text.replace(MARKER, entry + MARKER), encoding="utf-8")

    text = manifest_path.read_text(encoding="utf-8")
    block = yaml.safe_dump([stub(source_id, title, url)], sort_keys=False, width=110, allow_unicode=True)
    manifest_path.write_text(text.rstrip("\n") + "\n" + block, encoding="utf-8")
    return module
