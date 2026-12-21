"""Diff the desired catalogue against a snapshot of the live store.

Products are keyed by handle. A desired handle that is not on the store is created, even when its
variants reuse SKUs that live on other products today (ColorFill colour products take over the
SKUs of `colorfill-tube-*` and `colorfill-box`); those SKUs are only looked up to find the
current price each PriceChange starts from. Live variants whose SKU is in no ProductSpec are
reported in `unknown_variants` and never touched.

`python -m tools.catalogue.diff` (UNIKA_PRICELIST set) fetches the store, saves it as the
`store-state` snapshot, builds the catalogue and prints the ChangeSet counts.
"""
from __future__ import annotations

import argparse
import os
import sys
from collections import Counter
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Literal, Sequence

from tools.catalogue.model import ProductSpec, VariantSpec, money
from tools.catalogue.store import LiveProduct, LiveVariant, Redirect, StoreState

NZ_TRADE_CATALOG = "New Zealand Trade"
AU_TRADE_CATALOG = "Australia Trade"  # created in Task 7; absent until then

PriceField = Literal["store", "nz-trade", "au-trade"]


@dataclass(frozen=True)
class PriceChange:
    sku: str
    field: PriceField
    old: Decimal | None  # None: no price yet (new variant, or no fixed price in the catalog)
    new: Decimal


@dataclass
class ProductUpdate:
    handle: str
    product_id: str
    changes: dict[str, tuple] = field(default_factory=dict)  # field -> (live, desired)
    variant_options: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = field(default_factory=dict)
    new_variants: list[VariantSpec] = field(default_factory=list)


@dataclass
class ChangeSet:
    create_products: list[ProductSpec] = field(default_factory=list)
    update_products: list[ProductUpdate] = field(default_factory=list)
    price_changes: list[PriceChange] = field(default_factory=list)
    unknown_variants: list[str] = field(default_factory=list)
    redirects_to_create: list[Redirect] = field(default_factory=list)
    duplicate_skus: list[str] = field(default_factory=list)  # SKUs on more than one live variant

    def is_empty(self) -> bool:
        return not (self.create_products or self.update_products or self.price_changes
                    or self.redirects_to_create)


def _compare(old: Decimal | None, new: Decimal | None) -> bool:
    """True when `new` differs from `old` at 2 dp (round half up)."""
    if new is None:
        return False
    return old is None or money(old) != money(new)


def _product_update(spec: ProductSpec, live: LiveProduct) -> ProductUpdate | None:
    u = ProductUpdate(handle=spec.handle, product_id=live.id)
    for name, old, new in (("title", live.title, spec.title), ("status", live.status, spec.status),
                           ("template_suffix", live.template_suffix, spec.template_suffix),
                           ("option_names", live.option_names, spec.option_names)):
        if old != new:
            u.changes[name] = (old, new)
    on_live = {v.sku: v for v in live.variants}
    for v in spec.variants:
        if v.sku not in on_live:
            u.new_variants.append(v)
        elif on_live[v.sku].options != v.options:
            u.variant_options[v.sku] = (on_live[v.sku].options, v.options)
    return u if (u.changes or u.variant_options or u.new_variants) else None


def sku_index(store: StoreState) -> dict[str, list[tuple[LiveProduct, LiveVariant]]]:
    index: dict[str, list[tuple[LiveProduct, LiveVariant]]] = {}
    for p in store.products:
        for v in p.variants:
            index.setdefault(v.sku, []).append((p, v))
    return index


def pick_current(index: dict[str, list[tuple[LiveProduct, LiveVariant]]], sku: str,
                 handle: str) -> tuple[LiveProduct, LiveVariant] | None:
    """The live variant a desired variant is priced from: on the same handle, else on an ACTIVE
    product, else any. The report uses this too so both show the same current price."""
    hits = index.get(sku, [])
    for rank in (lambda p: p.handle == handle, lambda p: p.status == "ACTIVE", lambda p: True):
        for p, v in hits:
            if rank(p):
                return p, v
    return None


def diff(desired: Sequence[ProductSpec], store: StoreState) -> ChangeSet:
    cs = ChangeSet()
    live_by_handle = {p.handle: p for p in store.products}
    by_sku = sku_index(store)
    cs.duplicate_skus = sorted(s for s, hits in by_sku.items() if s and len(hits) > 1)

    def current(sku: str, handle: str) -> LiveVariant | None:
        found = pick_current(by_sku, sku, handle)
        return None if found is None else found[1]

    def fixed(title: str, variant: LiveVariant | None) -> Decimal | None:
        cat = store.catalog(title)
        if variant is None or cat is None or cat.price_list is None:
            return None
        return cat.price_list.fixed_prices.get(variant.id)

    existing_redirects = {r.path: r.target for r in store.redirects}
    for spec in desired:
        live = live_by_handle.get(spec.handle)
        if live is None:
            cs.create_products.append(spec)
        elif update := _product_update(spec, live):
            cs.update_products.append(update)

        for v in spec.variants:
            lv = current(v.sku, spec.handle)
            wanted: list[tuple[PriceField, Decimal | None, Decimal | None]] = [
                ("store", None if lv is None else lv.price, v.store_price)]
            if "nz-trade" in spec.markets:
                wanted.append(("nz-trade", fixed(NZ_TRADE_CATALOG, lv), v.nz_trade))
            if "au-trade" in spec.markets:
                wanted.append(("au-trade", fixed(AU_TRADE_CATALOG, lv), v.au_trade))
            cs.price_changes += [PriceChange(v.sku, f, None if old is None else money(old), money(new))
                                 for f, old, new in wanted if _compare(old, new)]

        target = f"/products/{spec.handle}"
        for old_handle in spec.redirect_from:
            path = f"/products/{old_handle}"
            if existing_redirects.get(path) != target:
                cs.redirects_to_create.append(Redirect(path=path, target=target))

    desired_skus = {v.sku for p in desired for v in p.variants}
    cs.unknown_variants = sorted({
        v.sku or f"(no SKU) {p.handle} / {v.title}"
        for p in store.products for v in p.variants if v.sku not in desired_skus})
    return cs


# --- command line -----------------------------------------------------------------------

def summary(cs: ChangeSet) -> list[str]:
    fields = Counter(pc.field for pc in cs.price_changes)
    first_set = Counter(pc.field for pc in cs.price_changes if pc.old is None)
    lines = [
        f"create_products: {len(cs.create_products)} "
        f"(ACTIVE spec {sum(p.status == 'ACTIVE' for p in cs.create_products)}, "
        f"DRAFT spec {sum(p.status == 'DRAFT' for p in cs.create_products)}, "
        f"variants {sum(len(p.variants) for p in cs.create_products)})",
        f"update_products: {len(cs.update_products)}",
    ]
    changed = Counter(k for u in cs.update_products for k in u.changes)
    for k, n in sorted(changed.items()):
        lines.append(f"  {k}: {n}")
    lines.append(f"  variant option values: {sum(len(u.variant_options) for u in cs.update_products)}")
    lines.append(f"  variants to add: {sum(len(u.new_variants) for u in cs.update_products)}")
    lines.append(f"price_changes: {len(cs.price_changes)}")
    for f in ("store", "nz-trade", "au-trade"):
        lines.append(f"  {f}: {fields[f]} ({first_set[f]} with no current price)")
    lines.append(f"redirects_to_create: {len(cs.redirects_to_create)}")
    lines.append(f"unknown_variants: {len(cs.unknown_variants)}"
                 + (f" — {', '.join(cs.unknown_variants)}" if cs.unknown_variants else ""))
    if cs.duplicate_skus:
        lines.append(f"SKUs on more than one live variant: {', '.join(cs.duplicate_skus)}")
    return lines


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pricelist", nargs="?", default=os.environ.get("UNIKA_PRICELIST"))
    args = ap.parse_args(argv)
    if not args.pricelist:
        ap.error("give the price list path or set UNIKA_PRICELIST")

    from tools.catalogue.images import has_image
    from tools.catalogue.model import build_catalogue
    from tools.catalogue.pricelist import load_pricelist
    from tools.catalogue.shopify import snapshot
    from tools.catalogue.store import fetch_laminate_matches, fetch_store

    store = fetch_store()
    path = snapshot("store-state", store.to_dict())
    print(f"store snapshot: {path} ({len(store.products)} products, "
          f"{sum(len(p.variants) for p in store.products)} variants)")
    catalogue = build_catalogue(load_pricelist(Path(args.pricelist)), has_image, fetch_laminate_matches())
    for line in summary(diff(catalogue, store)):
        print(line)
    for w in catalogue.warnings:
        print(f"WARNING: {w}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
