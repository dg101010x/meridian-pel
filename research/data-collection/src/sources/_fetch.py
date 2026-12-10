"""Shared, polite HTTP for research loaders: one place for the User-Agent, retries, rate limits,
robots.txt, on-disk caching and paginated APIs. New loaders should fetch through this module
instead of calling `requests` directly.

    from ._fetch import Fetcher
    f = Fetcher("iowa_liquor_sales", min_interval=1.0)
    path = f.download("https://example.org/file.zip")          # cached under raw_downloads/<id>/
    page = f.get_json("https://example.org/api", params={...})  # cached per (url, params)
    for rows in f.socrata("data.iowa.gov", "m3tr-qhgy", where="date >= '2024-01-01'"):
        ...

Rules it enforces:
- The User-Agent names the project and a contact address (PEP_CONTACT_EMAIL). Some hosts (BLS)
  refuse anonymous clients; none should be sent a fake browser string.
- At most one request per `min_interval` seconds per host, and 429/5xx are retried with
  exponential backoff that honours Retry-After.
- Content-Signal in robots.txt is honoured for every request to a host: `ai-train=no` refuses,
  because this data trains a model. Overriding needs `ignore_ai_train_signal=True` and a
  recorded reason in the manifest (for example, written permission from the publisher).
- robots.txt is checked before any page fetch. Documented data APIs (Socrata, CKAN, plain file
  downloads named by the publisher) pass `robots=False` explicitly, so the choice is visible.
- Responses are cached under data/raw_downloads/<source_id>/, so a re-run does not hit the host
  again. `force=True` refetches. Nothing under data/ is committed.

Environment:
- PEP_CONTACT_EMAIL   contact address for the User-Agent (required by some hosts)
- SOCRATA_APP_TOKEN   optional Socrata app token; raises the anonymous rate limit
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from typing import Iterator, Optional
from urllib import robotparser
from urllib.parse import urlencode, urlsplit

import requests

ROOT = Path(__file__).resolve().parent.parent.parent
RAW_DIR = ROOT / "data" / "raw_downloads"

CONTACT_EMAIL = os.environ.get("PEP_CONTACT_EMAIL", "opensource@example.com")
USER_AGENT = f"price-elasticity-lab/3.0 (research; contact: {CONTACT_EMAIL})"
RETRY_STATUS = {429, 500, 502, 503, 504}


class RobotsDisallowed(RuntimeError):
    """robots.txt forbids this path for our User-Agent."""


class ContentSignalRefused(RuntimeError):
    """The site's robots.txt reserves its content against model training (Content-Signal: ai-train=no)."""


def parse_content_signals(lines: list) -> dict:
    """Content-Signal values from the `User-agent: *` group, e.g. {"ai-train": "no", "search": "yes"}."""
    out: dict = {}
    star = False
    for raw in lines:
        line = raw.split("#", 1)[0].strip()
        if not line or ":" not in line:
            continue
        key, _, val = line.partition(":")
        key, val = key.strip().lower(), val.strip()
        if key == "user-agent":
            star = val == "*"
        elif key == "content-signal" and star:
            for pair in val.split(","):
                k, _, v = pair.partition("=")
                if k.strip():
                    out[k.strip().lower()] = v.strip().lower()
    return out


class Fetcher:
    def __init__(self, source_id: str, *, min_interval: float = 1.0, max_retries: int = 5,
                 backoff: float = 2.0, timeout: float = 120.0, raw_dir: Path = RAW_DIR,
                 session: Optional[requests.Session] = None, sleep=time.sleep,
                 ignore_ai_train_signal: bool = False):
        self.source_id = source_id
        self.cache_dir = raw_dir / source_id
        self.min_interval = min_interval
        self.max_retries = max_retries
        self.backoff = backoff
        self.timeout = timeout
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self._sleep = sleep
        self._last: dict[str, float] = {}
        self._robots: dict[str, robotparser.RobotFileParser] = {}
        self._signals: dict[str, dict] = {}
        self.ignore_ai_train_signal = ignore_ai_train_signal
        self.requests_made = 0

    # -- low level -----------------------------------------------------------------------------

    def _throttle(self, host: str) -> None:
        wait = self._last.get(host, 0.0) + self.min_interval - time.monotonic()
        if wait > 0:
            self._sleep(wait)
        self._last[host] = time.monotonic()

    def _load_robots(self, url: str) -> str:
        parts = urlsplit(url)
        base = f"{parts.scheme}://{parts.netloc}"
        if base not in self._robots:
            rp = robotparser.RobotFileParser()
            lines: list = []
            try:
                r = self.session.get(f"{base}/robots.txt", timeout=30)
                self.requests_made += 1
                # No robots.txt (4xx) means no restrictions; a 5xx is treated the same way here
                # because the publisher's server error is not a refusal.
                if r.status_code == 200:
                    lines = r.text.splitlines()
            except requests.RequestException:
                pass
            rp.parse(lines)
            self._robots[base] = rp
            self._signals[base] = parse_content_signals(lines)
        return base

    def allowed(self, url: str) -> bool:
        return self._robots[self._load_robots(url)].can_fetch(USER_AGENT, url)

    def content_signals(self, url: str) -> dict:
        return self._signals[self._load_robots(url)]

    def request(self, url: str, *, params: Optional[dict] = None, robots: bool = True,
                stream: bool = False, headers: Optional[dict] = None) -> requests.Response:
        """GET with throttling, robots check and retry. Raises for a final non-2xx."""
        if not self.ignore_ai_train_signal and self.content_signals(url).get("ai-train") == "no":
            raise ContentSignalRefused(f"{urlsplit(url).netloc} sets Content-Signal ai-train=no")
        if robots and not self.allowed(url):
            raise RobotsDisallowed(url)
        host = urlsplit(url).netloc
        for attempt in range(self.max_retries + 1):
            self._throttle(host)
            try:
                r = self.session.get(url, params=params, stream=stream, timeout=self.timeout,
                                     headers=headers)
                self.requests_made += 1
            except (requests.ConnectionError, requests.Timeout):
                if attempt == self.max_retries:
                    raise
                self._sleep(self.backoff ** attempt)
                continue
            if r.status_code in RETRY_STATUS and attempt < self.max_retries:
                retry_after = r.headers.get("Retry-After", "")
                delay = float(retry_after) if retry_after.isdigit() else self.backoff ** attempt
                r.close()
                self._sleep(delay)
                continue
            r.raise_for_status()
            return r
        raise AssertionError("unreachable")

    # -- cached helpers ------------------------------------------------------------------------

    def _key(self, url: str, params: Optional[dict]) -> str:
        full = url + ("?" + urlencode(sorted((params or {}).items())) if params else "")
        return hashlib.sha256(full.encode()).hexdigest()[:20]

    def download(self, url: str, name: Optional[str] = None, *, force: bool = False,
                 robots: bool = False) -> Path:
        """Stream a file to raw_downloads/<source_id>/<name>; skip if it is already there.

        File downloads named by a publisher default to robots=False; pass robots=True when the
        URL was discovered by crawling pages rather than published as a download link.
        """
        dest = self.cache_dir / (name or urlsplit(url).path.rsplit("/", 1)[-1] or self._key(url, None))
        if dest.exists() and not force:
            return dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".part")
        with self.request(url, robots=robots, stream=True) as r, open(tmp, "wb") as fh:
            for chunk in r.iter_content(1 << 20):
                fh.write(chunk)
        tmp.replace(dest)
        return dest

    def get_text(self, url: str, *, params: Optional[dict] = None, force: bool = False,
                 robots: bool = True) -> str:
        """A page's text, cached on disk. Use for HTML scraping; robots.txt is checked by default."""
        path = self.cache_dir / "pages" / f"{self._key(url, params)}.txt"
        if path.exists() and not force:
            return path.read_text(encoding="utf-8")
        text = self.request(url, params=params, robots=robots).text
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return text

    def get_json(self, url: str, *, params: Optional[dict] = None, force: bool = False,
                 robots: bool = False, headers: Optional[dict] = None):
        """A JSON API response, cached on disk per (url, params). APIs default to robots=False."""
        path = self.cache_dir / "api" / f"{self._key(url, params)}.json"
        if path.exists() and not force:
            return json.loads(path.read_text(encoding="utf-8"))
        data = self.request(url, params=params, robots=robots, headers=headers).json()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")
        return data

    def socrata(self, domain: str, dataset: str, *, select: Optional[str] = None,
                where: Optional[str] = None, order: str = ":id", page_size: int = 50_000,
                max_pages: Optional[int] = None, force: bool = False) -> Iterator[list]:
        """Page through a Socrata SODA endpoint (data.iowa.gov, data.cityofchicago.org, ...).

        Yields one list of row dicts per page. A stable `order` is required for paging to be
        correct; `:id` is Socrata's row id. Each page is cached, so an interrupted pull resumes.
        """
        token = os.environ.get("SOCRATA_APP_TOKEN")
        headers = {"X-App-Token": token} if token else None
        url = f"https://{domain}/resource/{dataset}.json"
        offset, pages = 0, 0
        while max_pages is None or pages < max_pages:
            params = {"$limit": page_size, "$offset": offset, "$order": order}
            if select:
                params["$select"] = select
            if where:
                params["$where"] = where
            rows = self.get_json(url, params=params, force=force, headers=headers)
            if rows:
                yield rows
            pages += 1
            if len(rows) < page_size:
                return
            offset += page_size
