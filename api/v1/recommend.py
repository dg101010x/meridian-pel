"""Vercel Python function: /api/v1/recommend (HTTP shell only; the logic lives in the private engine submodule)."""

import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "engine" / "src"))

from laee.service.handlers import serve  # noqa: E402

ROUTE = "recommend"


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        serve(self, ROUTE)

    def do_POST(self):
        serve(self, ROUTE)

    def do_OPTIONS(self):
        serve(self, ROUTE)

    def do_PUT(self):
        serve(self, ROUTE)

    def do_PATCH(self):
        serve(self, ROUTE)

    def do_DELETE(self):
        serve(self, ROUTE)

    def log_message(self, format, *args):  # noqa: A002 - keep request lines out of the log
        pass
