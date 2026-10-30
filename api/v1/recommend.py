"""Vercel Python function: /api/v1/recommend (HTTP shell only; the logic lives in the private engine, fetched at build time)."""

import json
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "engine" / "src"))

try:
    from laee.service.handlers import serve
except ImportError:  # the engine was not installed at build time (no ENGINE_REPO_TOKEN)
    serve = None

ROUTE = "recommend"


class handler(BaseHTTPRequestHandler):
    def _serve(self):
        if serve is not None:
            serve(self, ROUTE)
            return
        body = json.dumps({"error": {"code": "engine_not_installed", "message": "The estimation engine is not installed in this deployment."}}).encode()
        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_OPTIONS = do_PUT = do_PATCH = do_DELETE = _serve

    def log_message(self, format, *args):  # noqa: A002 - keep request lines out of the log
        pass
