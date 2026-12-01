"""The shared fetcher against a local HTTP server: no internet needed."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import pytest
import requests

from src.sources import _fetch
from src.sources._fetch import ContentSignalRefused, Fetcher, RobotsDisallowed, parse_content_signals


class Server:
    def __init__(self):
        self.hits: list[str] = []
        self.user_agents: list[str] = []
        self.fail_first: dict[str, int] = {}
        self.rows = [{"id": i} for i in range(5)]
        self.robots = "User-agent: *\nDisallow: /private/\n"
        srv = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, code, body, ctype="text/plain", extra=None):
                data = body.encode() if isinstance(body, str) else body
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                for k, v in (extra or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                path = urlsplit(self.path).path
                srv.hits.append(path)
                srv.user_agents.append(self.headers.get("User-Agent", ""))
                if srv.fail_first.get(path, 0) > 0:
                    srv.fail_first[path] -= 1
                    return self._send(429, "slow down", extra={"Retry-After": "0"})
                if path == "/robots.txt":
                    return self._send(200, srv.robots)
                if path == "/resource/abcd-1234.json":
                    q = parse_qs(urlsplit(self.path).query)
                    lim, off = int(q["$limit"][0]), int(q["$offset"][0])
                    return self._send(200, json.dumps(srv.rows[off:off + lim]), "application/json")
                if path == "/file.csv":
                    return self._send(200, "a,b\n1,2\n")
                if path in ("/page", "/private/page"):
                    return self._send(200, "<html>ok</html>", "text/html")
                return self._send(404, "nope")

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()


@pytest.fixture
def server():
    s = Server()
    yield s
    s.httpd.shutdown()


@pytest.fixture
def fetcher(tmp_path):
    return Fetcher("test_source", min_interval=0, backoff=0, raw_dir=tmp_path, sleep=lambda s: None)


def test_user_agent_names_project_and_contact(server, fetcher):
    fetcher.download(f"{server.base}/file.csv")
    assert server.user_agents[-1] == _fetch.USER_AGENT
    assert "contact:" in _fetch.USER_AGENT and "Mozilla" not in _fetch.USER_AGENT


def test_download_is_cached_and_atomic(server, fetcher, tmp_path):
    p = fetcher.download(f"{server.base}/file.csv")
    assert p == tmp_path / "test_source" / "file.csv"
    assert p.read_text() == "a,b\n1,2\n"
    assert not list(p.parent.glob("*.part"))
    fetcher.download(f"{server.base}/file.csv")
    assert server.hits.count("/file.csv") == 1
    fetcher.download(f"{server.base}/file.csv", force=True)
    assert server.hits.count("/file.csv") == 2


def test_retries_429_then_succeeds(server, fetcher):
    server.fail_first["/file.csv"] = 2
    fetcher.download(f"{server.base}/file.csv")
    assert server.hits.count("/file.csv") == 3


def test_gives_up_after_max_retries(server, tmp_path):
    f = Fetcher("t", min_interval=0, backoff=0, max_retries=1, raw_dir=tmp_path, sleep=lambda s: None)
    server.fail_first["/file.csv"] = 5
    with pytest.raises(requests.HTTPError):
        f.download(f"{server.base}/file.csv")


def test_robots_blocks_disallowed_pages(server, fetcher):
    assert "ok" in fetcher.get_text(f"{server.base}/page")
    with pytest.raises(RobotsDisallowed):
        fetcher.get_text(f"{server.base}/private/page")
    assert "/private/page" not in server.hits
    fetcher.get_text(f"{server.base}/page", force=True)
    assert server.hits.count("/robots.txt") == 1


def test_page_text_is_cached(server, fetcher):
    fetcher.get_text(f"{server.base}/page")
    fetcher.get_text(f"{server.base}/page")
    assert server.hits.count("/page") == 1


def test_socrata_pages_until_short_page(server, fetcher, monkeypatch):
    monkeypatch.setattr(fetcher, "get_json", _rehost(fetcher.get_json, server.base))
    pages = list(fetcher.socrata("example.org", "abcd-1234", page_size=2))
    assert [len(p) for p in pages] == [2, 2, 1]
    assert [r["id"] for p in pages for r in p] == list(range(5))


def test_socrata_exact_multiple_stops_on_empty_page(server, fetcher, monkeypatch):
    server.rows = server.rows[:4]
    monkeypatch.setattr(fetcher, "get_json", _rehost(fetcher.get_json, server.base))
    pages = list(fetcher.socrata("example.org", "abcd-1234", page_size=2))
    assert [len(p) for p in pages] == [2, 2]


def _rehost(get_json, base):
    """socrata() builds https://<domain>/...; point it at the local server instead."""
    def inner(url, **kw):
        return get_json(base + urlsplit(url).path, **kw)
    return inner


def test_content_signal_ai_train_no_refuses_every_request(server, tmp_path):
    server.robots = "User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /\n"
    f = Fetcher("t", min_interval=0, raw_dir=tmp_path, sleep=lambda s: None)
    with pytest.raises(ContentSignalRefused):
        f.download(f"{server.base}/file.csv")
    assert "/file.csv" not in server.hits
    ok = Fetcher("t", min_interval=0, raw_dir=tmp_path, sleep=lambda s: None, ignore_ai_train_signal=True)
    assert ok.download(f"{server.base}/file.csv").exists()


def test_parse_content_signals_reads_only_star_group():
    lines = ["# c", "User-agent: GPTBot", "Content-Signal: ai-train=yes",
             "User-agent: *", "Content-Signal: search=yes,ai-train=no,use=reference", "Allow: /"]
    assert parse_content_signals(lines) == {"search": "yes", "ai-train": "no", "use": "reference"}
