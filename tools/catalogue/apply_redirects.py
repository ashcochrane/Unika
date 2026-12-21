"""301 redirects for product URLs that go away: every ProductSpec.redirect_from (old ColorFill tube
handles, including the `*-copy` duplicates) plus the two fixed ones below.

`python -m tools.catalogue.apply_redirects --only-staged` writes them to out/redirects.csv and
touches nothing on the store. Without flags it lists the ones missing from the store; `--apply`
snapshots the store's redirects, then creates the missing ones (Task 11, once the target pages exist). UNIKA_PRICELIST must be set.
"""
from __future__ import annotations

import argparse
import csv
import os
from pathlib import Path
from typing import Callable, Sequence

from tools.catalogue.model import ProductSpec
from tools.catalogue.shopify import snapshot_name
from tools.catalogue.store import REDIRECTS_QUERY, Redirect, _pages

OUT = Path(__file__).parent / "out" / "redirects.csv"
FIXED = (
    Redirect("/products/magic-eraser", "/collections/cleaners"),
    Redirect("/products/colorfill-box", "/collections/colorfill"),
)

# Validated with the Shopify AI Toolkit validator (admin 2026-10).
URL_REDIRECT_CREATE = """mutation UrlRedirectCreate($urlRedirect: UrlRedirectInput!) {
  urlRedirectCreate(urlRedirect: $urlRedirect) { urlRedirect { id path target } userErrors { field message } } }"""


class RedirectError(Exception):
    pass


def wanted(catalogue: Sequence[ProductSpec]) -> list[Redirect]:
    found = [Redirect(f"/products/{old}", f"/products/{spec.handle}")
             for spec in catalogue for old in spec.redirect_from] + list(FIXED)
    by_path: dict[str, Redirect] = {}
    for r in found:
        if r.path in by_path and by_path[r.path].target != r.target:
            raise RedirectError(f"{r.path} wanted to two targets: {by_path[r.path].target}, {r.target}")
        by_path.setdefault(r.path, r)
    return list(by_path.values())


def to_create(want: Sequence[Redirect], existing: Sequence[Redirect]) -> list[Redirect]:
    live = {r.path: r.target for r in existing}
    clashes = [f"{r.path} (store: {live[r.path]}, wanted: {r.target})"
               for r in want if r.path in live and live[r.path] != r.target]
    if clashes:
        raise RedirectError("store already redirects elsewhere: " + "; ".join(clashes))
    return [r for r in want if r.path not in live]


def write_staged(redirects: Sequence[Redirect], path: Path = OUT) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["path", "target"])
        w.writerows([r.path, r.target] for r in redirects)
    return path


def create(redirects: Sequence[Redirect], gql: Callable[..., dict]) -> None:
    for r in redirects:
        gql(URL_REDIRECT_CREATE, {"urlRedirect": {"path": r.path, "target": r.target}}, mutation=True)
        print(f"created {r.path} -> {r.target}")


def apply_missing(want: Sequence[Redirect], gql: Callable[..., dict],
                  snapshot: Callable[[str, object], object]) -> list[Redirect]:
    """Create the wanted redirects the store lacks, after snapshotting the store's redirects."""
    existing = [Redirect(n["path"], n["target"], n["id"]) for n in _pages(gql, REDIRECTS_QUERY, "urlRedirects")]
    missing = to_create(want, existing)
    if missing:
        path = snapshot(snapshot_name("apply_redirects"),
                        [{"id": r.id, "path": r.path, "target": r.target} for r in existing])
        print(f"snapshot: {path}")
        create(missing, gql)
    return missing


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pricelist", nargs="?", default=os.environ.get("UNIKA_PRICELIST"))
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="create the missing redirects on the store")
    mode.add_argument("--only-staged", action="store_true", help=f"write {OUT.name} only; no store access")
    args = ap.parse_args(argv)
    if not args.pricelist:
        ap.error("give the price list path or set UNIKA_PRICELIST")

    from tools.catalogue.images import has_image
    from tools.catalogue.model import build_catalogue
    from tools.catalogue.pricelist import load_pricelist

    want = wanted(build_catalogue(load_pricelist(Path(args.pricelist)), has_image))
    if args.only_staged:
        print(f"{len(want)} redirects staged: {write_staged(want)}")
        return 0

    from tools.catalogue.shopify import gql, snapshot

    if args.apply:
        apply_missing(want, gql, snapshot)
        return 0
    existing = [Redirect(n["path"], n["target"], n["id"]) for n in _pages(gql, REDIRECTS_QUERY, "urlRedirects")]
    missing = to_create(want, existing)
    for r in missing:
        print(f"{r.path} -> {r.target}")
    print(f"{len(missing)} of {len(want)} redirects missing from the store")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
