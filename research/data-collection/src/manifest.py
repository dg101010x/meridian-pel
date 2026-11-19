"""Load, check and refresh manifest/sources.yaml.

    python -m src.manifest check     # rule check, plus hash/row drift against local data/
    python -m src.manifest refresh   # rewrite sha256, rows, retrieved_at and loader_sha

The rules here are the ones in research/data-expansion/04-audit-and-integration.md (5.2, 5.4, 5.5):
class C sources and anything that is not a demand panel or a published estimate can never be
prior-eligible, and a blocking known issue keeps a source out of priors until it is fixed.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "manifest" / "sources.yaml"
DATA = ROOT / "data"

REQUIRED = (
    "source_id", "title", "upstream_dataset", "url", "retrieved_at", "files", "loader", "loader_sha",
    "licence_spdx", "licence_url", "attribution", "commercial_use", "redistribution_class", "relation",
    "unit_of_observation", "granularity", "date_range", "geography", "currency", "promo_observed",
    "cost_observed", "known_issues", "prior_eligible", "prior_reason",
)
COMMERCIAL = {"yes", "no", "unclear"}
CLASSES = {"A", "B", "C"}
RELATIONS = {"demand", "supply", "choice", "price_only", "covariate", "estimate", "other"}
PRIOR_RELATIONS = {"demand", "estimate"}


def load(path: Path = MANIFEST) -> dict:
    with open(path, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def problems(manifest: dict) -> list[str]:
    """Every rule violation in the manifest, as readable strings. Empty means valid."""
    out: list[str] = []
    seen_ids: set[str] = set()
    seen_paths: set[str] = set()
    for i, s in enumerate(manifest.get("sources") or []):
        sid = s.get("source_id") or f"<entry {i}>"
        missing = [k for k in REQUIRED if k not in s]
        if missing:
            out.append(f"{sid}: missing fields {missing}")
            continue
        if sid in seen_ids:
            out.append(f"{sid}: duplicate source_id")
        seen_ids.add(sid)
        if s["commercial_use"] not in COMMERCIAL:
            out.append(f"{sid}: commercial_use {s['commercial_use']!r} not in {sorted(COMMERCIAL)}")
        if s["redistribution_class"] not in CLASSES:
            out.append(f"{sid}: redistribution_class {s['redistribution_class']!r} not in A/B/C")
        if s["relation"] not in RELATIONS:
            out.append(f"{sid}: relation {s['relation']!r} not in {sorted(RELATIONS)}")
        if not s["files"]:
            out.append(f"{sid}: no files")
        for f in s["files"]:
            p = f.get("path", "")
            if p in seen_paths:
                out.append(f"{sid}: file {p} is listed by two sources")
            seen_paths.add(p)
            if p.startswith("/") or ".." in Path(p).parts:
                out.append(f"{sid}: file path {p!r} must be relative to data/")
        if not s["prior_reason"]:
            out.append(f"{sid}: prior_reason is empty")
        if s["prior_eligible"]:
            if s["redistribution_class"] == "C":
                out.append(f"{sid}: class C source marked prior_eligible")
            if s["relation"] not in PRIOR_RELATIONS:
                out.append(f"{sid}: relation {s['relation']!r} marked prior_eligible")
            if any(k.get("blocking") for k in s["known_issues"]):
                out.append(f"{sid}: has a blocking known issue but is marked prior_eligible")
    return out


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _parts(path: Path) -> list[Path]:
    return sorted(path.rglob("*.parquet"))


def sha256(path: Path) -> str:
    """A file's sha256; for a parquet partition directory, a hash over each part's path and hash."""
    if not path.is_dir():
        return _file_sha256(path)
    h = hashlib.sha256()
    for part in _parts(path):
        h.update(f"{part.relative_to(path).as_posix()}:{_file_sha256(part)}\n".encode())
    return h.hexdigest()


def count_rows(path: Path) -> int:
    if path.is_dir():
        import pyarrow.parquet as pq

        return sum(pq.ParquetFile(p).metadata.num_rows for p in _parts(path))
    import pandas as pd

    return sum(len(c) for c in pd.read_csv(path, usecols=[0], chunksize=500_000, low_memory=False))


def _loader_file(target: str) -> Path:
    module = target.partition(":")[0]
    return ROOT / (module.replace(".", "/") + ".py")


def drift(manifest: dict, data_dir: Path = DATA) -> list[str]:
    """Local files whose hash no longer matches the manifest (missing files are skipped)."""
    out = []
    for s in manifest["sources"]:
        for f in s["files"]:
            p = data_dir / f["path"]
            if p.exists() and f.get("sha256") and sha256(p) != f["sha256"]:
                out.append(f"{s['source_id']}: {f['path']} changed since the manifest was refreshed")
    return out


def refresh(path: Path = MANIFEST, data_dir: Path = DATA) -> dict:
    """Fill sha256, rows, retrieved_at and loader_sha from local files; leave the rest alone."""
    text = path.read_text(encoding="utf-8")
    header = "".join(line for line in text.splitlines(keepends=True) if line.startswith("#"))
    manifest = yaml.safe_load(text)
    for s in manifest["sources"]:
        stamps = []
        for f in s["files"]:
            p = data_dir / f["path"]
            if not p.exists():
                continue
            f["sha256"] = sha256(p)
            f["rows"] = count_rows(p)
            stamps.append(dt.datetime.fromtimestamp(p.stat().st_mtime, dt.timezone.utc))
        if stamps:
            s["retrieved_at"] = max(stamps).strftime("%Y-%m-%dT%H:%M:%SZ")
        if s["loader"]:
            lf = _loader_file(s["loader"])
            s["loader_sha"] = sha256(lf)[:12] if lf.exists() else None
    path.write_text(header + yaml.safe_dump(manifest, sort_keys=False, width=110, allow_unicode=True),
                    encoding="utf-8")
    return manifest


def main(argv: list[str]) -> int:
    if argv[:1] == ["refresh"]:
        m = refresh()
        print(f"refreshed {len(m['sources'])} sources")
        return 0
    m = load()
    issues = problems(m) + drift(m)
    for line in issues:
        print(line)
    print(f"{len(m['sources'])} sources, {len(issues)} problem(s)")
    return 1 if issues else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
