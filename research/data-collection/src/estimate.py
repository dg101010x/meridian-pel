"""One shared estimator for every research fit (integration design 04, section 5.5, step 1).

    log(units) = b * log(price) + controls + fixed effects + e

Fixed effects are absorbed by alternating projections (any number of dimensions, no dummy
matrices), then the slope is fitted by OLS, or by 2SLS when instruments are given. Standard
errors are cluster-robust (CR1) on the named cluster, or HC1 when there is none. Fixed effects
nested in the clusters are not counted against the degrees of freedom, the usual convention.

Callers build a frame with the columns named in a `Spec` and call `fit(df, spec)`.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class Spec:
    y: str                                    # log quantity column
    x: str                                    # log price column (the coefficient reported)
    controls: tuple[str, ...] = ()
    fe: tuple[tuple[str, ...], ...] = ()      # each entry is one FE dimension; a tuple of columns is an interaction
    instruments: tuple[str, ...] = ()         # excluded instruments for x; empty means OLS
    cluster: tuple[str, ...] | None = None    # cluster columns (interacted); None means HC1
    tol: float = 1e-10
    max_iter: int = 500

    @property
    def identification(self) -> str:
        return "iv" if self.instruments else "descriptive"

    def hash(self) -> str:
        return hashlib.sha256(json.dumps(asdict(self), sort_keys=True).encode()).hexdigest()[:12]


@dataclass
class Result:
    estimate: float
    se: float
    n_obs: int
    n_clusters: int
    coef: dict = field(default_factory=dict)
    first_stage_f: float | None = None
    iterations: int = 0

    @property
    def ci(self) -> tuple[float, float]:
        return self.estimate - 1.96 * self.se, self.estimate + 1.96 * self.se


def _codes(df: pd.DataFrame, cols: tuple[str, ...]) -> np.ndarray:
    if len(cols) == 1:
        return pd.factorize(df[cols[0]], use_na_sentinel=False)[0]
    return df.groupby(list(cols), sort=False, dropna=False).ngroup().to_numpy()


def absorb(X: np.ndarray, groups: list[np.ndarray], tol: float = 1e-10, max_iter: int = 500) -> tuple[np.ndarray, int]:
    """Demean the columns of X on every FE dimension until the change is below tol."""
    X = X.astype(float).copy()
    if not groups:
        return X - X.mean(axis=0), 0
    counts = [np.bincount(g) for g in groups]
    scale = max(np.abs(X).max(), 1.0)
    for it in range(1, max_iter + 1):
        delta = 0.0
        for g, n in zip(groups, counts):
            for j in range(X.shape[1]):
                m = (np.bincount(g, X[:, j], minlength=len(n)) / n)[g]
                X[:, j] -= m
                delta = max(delta, np.abs(m).max())
        if len(groups) == 1 or delta < tol * scale:
            return X, it
    raise RuntimeError(f"fixed effects did not converge in {max_iter} iterations (last change {delta:.2e})")


def _cluster_meat(Xs: np.ndarray, u: np.ndarray, clusters: np.ndarray) -> np.ndarray:
    k = Xs.shape[1]
    scores = Xs * u[:, None]
    G = clusters.max() + 1
    S = np.zeros((G, k))
    for j in range(k):
        S[:, j] = np.bincount(clusters, scores[:, j], minlength=G)
    return S.T @ S


def fit(df: pd.DataFrame, spec: Spec) -> Result:
    cols = [spec.y, spec.x, *spec.controls, *spec.instruments]
    needed = set(cols) | {c for dim in spec.fe for c in dim} | set(spec.cluster or ())
    d = df[list(needed)].replace([np.inf, -np.inf], np.nan).dropna().reset_index(drop=True)
    if len(d) < 3:
        raise ValueError("fewer than 3 usable rows")

    groups = [_codes(d, dim) for dim in spec.fe]
    M, iters = absorb(d[cols].to_numpy(float), groups, spec.tol, spec.max_iter)
    k_ctrl = len(spec.controls)
    y = M[:, 0]
    X = M[:, 1:2 + k_ctrl]                     # [x, controls]
    names = [spec.x, *spec.controls]

    first_f = None
    if spec.instruments:
        Z = np.column_stack([M[:, 2 + k_ctrl:], M[:, 2:2 + k_ctrl]])   # [instruments, controls]
        pi, *_ = np.linalg.lstsq(Z, X, rcond=None)
        Xhat = Z @ pi
        beta, *_ = np.linalg.lstsq(Xhat, y, rcond=None)
        # First-stage F on the excluded instruments (partialling out controls), homoskedastic form.
        C = M[:, 2:2 + k_ctrl]
        x_r = X[:, 0] - (C @ np.linalg.lstsq(C, X[:, 0], rcond=None)[0] if k_ctrl else 0)
        Zi = M[:, 2 + k_ctrl:]
        Zi_r = Zi - (C @ np.linalg.lstsq(C, Zi, rcond=None)[0] if k_ctrl else 0)
        g, *_ = np.linalg.lstsq(Zi_r, x_r, rcond=None)
        ess = ((Zi_r @ g) ** 2).sum()
        rss = ((x_r - Zi_r @ g) ** 2).sum()
        q = Zi.shape[1]
        first_f = float((ess / q) / (rss / max(len(d) - q - k_ctrl, 1)))
        Xs = Xhat
    else:
        beta, *_ = np.linalg.lstsq(X, y, rcond=None)
        Xs = X
    u = y - X @ beta

    n, k = Xs.shape
    bread = np.linalg.inv(Xs.T @ Xs)
    if spec.cluster:
        cl = _codes(d, tuple(spec.cluster))
        G = int(cl.max() + 1)
        meat = _cluster_meat(Xs, u, cl)
        c = (G / max(G - 1, 1)) * ((n - 1) / max(n - k, 1))
    else:
        G = n
        meat = (Xs * (u ** 2)[:, None]).T @ Xs
        c = n / max(n - k - sum(len(np.unique(g)) for g in groups), 1)
    V = c * bread @ meat @ bread
    return Result(
        estimate=float(beta[0]), se=float(np.sqrt(V[0, 0])), n_obs=n, n_clusters=G,
        coef=dict(zip(names, map(float, beta))), first_stage_f=first_f, iterations=iters,
    )
