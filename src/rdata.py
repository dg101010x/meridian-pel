"""Minimal RData (.rda) reader -- just enough to pull a data.frame out.

Vendored rather than depended on: `pyreadr` is the usual way to do this, but it
ships a C extension that will not build on a stock macOS/Python 3.9 toolchain
(`Could not build wheels for pyreadr`), and this project's whole point is that
the data step runs anywhere with pandas and requests. The format is stable and
documented, and a data.frame only exercises a small corner of it.

R's serialization format is XDR (big-endian) SEXPs. We only handle the node
types a plain data.frame is built from: pairlists (attributes), character
vectors, real/integer/logical vectors, factors, and the generic vector that
holds the columns.
"""
import gzip, struct

NILVALUE, SYM, LIST, CHARSXP = 254, 1, 2, 9
LGL, INT, REAL, STR, VEC = 10, 13, 14, 16, 19
NA_INT = -2147483648


class R:
    def __init__(self, buf):
        self.b, self.i = buf, 0
        self.refs = []

    def int(self):
        v = struct.unpack(">i", self.b[self.i:self.i + 4])[0]
        self.i += 4
        return v

    def dbl(self):
        v = struct.unpack(">d", self.b[self.i:self.i + 8])[0]
        self.i += 8
        return v

    def raw(self, n):
        v = self.b[self.i:self.i + n]
        self.i += n
        return v

    def read(self):
        flags = self.int()
        t = flags & 0xFF
        if t == NILVALUE or t == 0:
            return None
        if t == 0xFF:                       # reference to earlier symbol
            idx = (flags >> 8) - 1
            return self.refs[idx]
        if t == SYM:
            s = self.read()
            self.refs.append(s)
            return s
        if t == LIST:
            has_attr, has_tag = flags & 0x200, flags & 0x400
            attr = self.read() if has_attr else None
            tag = self.read() if has_tag else None
            car = self.read()
            cdr = self.read()
            out = {tag: car} if tag else {}
            if isinstance(cdr, dict):
                out.update(cdr)
            return out
        if t == CHARSXP:
            n = self.int()
            return "" if n < 0 else self.raw(n).decode("latin-1")
        if t in (LGL, INT):
            n = self.int()
            vals = [self.int() for _ in range(n)]
            vals = [None if v == NA_INT else v for v in vals]
            if t == LGL:
                vals = [None if v is None else bool(v) for v in vals]
            return self._attrs(flags, vals)
        if t == REAL:
            n = self.int()
            return self._attrs(flags, [self.dbl() for _ in range(n)])
        if t == STR:
            n = self.int()
            return self._attrs(flags, [self.read() for _ in range(n)])
        if t == VEC:
            n = self.int()
            return self._attrs(flags, [self.read() for _ in range(n)])
        raise ValueError(f"unhandled SEXP type {t} at byte {self.i}")

    def _attrs(self, flags, vals):
        """Attach attributes if present; decode factors to their labels."""
        if not flags & 0x200:
            return vals
        a = self.read() or {}
        levels = a.get("levels")
        cls = a.get("class")
        if levels and cls and "factor" in (cls if isinstance(cls, list) else [cls]):
            return [None if v is None else levels[v - 1] for v in vals]
        return _Attr(vals, a)


class _Attr(list):
    def __init__(self, vals, attrs):
        super().__init__(vals)
        self.attrs = attrs


def _decompress(path):
    """R writes .rda with gzip, bzip2, xz, or no compression at all."""
    import bz2, lzma
    raw = open(path, "rb").read()
    for magic, fn in ((b"\x1f\x8b", gzip.decompress),
                      (b"BZh", bz2.decompress),
                      (b"\xfd7zXZ", lzma.decompress)):
        if raw.startswith(magic):
            return fn(raw)
    return raw


def read_rda(path):
    """Return {object_name: value}. Top level of an .rda is a tagged pairlist."""
    buf = _decompress(path)
    i = buf.index(b"\n", buf.index(b"\n") + 1) + 1   # skip "RDX2\n"/"RDX3\n" + "X\n"
    r = R(buf[i:])
    fmt = r.int()
    r.int(); r.int()                                  # writer + min-reader versions
    if fmt >= 3:
        n = r.int()                                   # native encoding, e.g. "UTF-8"
        r.raw(n)
    return r.read() or {}


def to_frame(obj):
    """Turn a parsed R data.frame (VECSXP + names attribute) into a DataFrame."""
    import pandas as pd
    attrs = getattr(obj, "attrs", {})
    names = attrs.get("names")
    if not names:
        raise ValueError("not a data.frame: no names attribute")
    return pd.DataFrame({n: list(col) for n, col in zip(names, obj)})
