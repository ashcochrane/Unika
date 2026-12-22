"""The desired catalogue: plain-data ProductSpecs built from the IPS price list.

Later steps diff these specs against the live store and apply them; nothing here talks to Shopify.
"""
from __future__ import annotations

import argparse
import os
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Callable, Iterable, Literal, Mapping, Sequence

from tools.catalogue.pricelist import PriceList, ShopifyRow, Sku, load_pricelist

Market = Literal["nz", "nz-trade", "au-trade"]
HasImage = Callable[[str], bool]
LaminateMatches = Mapping[str, Sequence[str]]  # colour key ("402") -> laminate names

# Sheet Category -> Shopify standard product taxonomy category. Every GID below was resolved
# against the live store's Admin API `taxonomy` query on 2026-12-21; ha-1-8, ha-1-2,
# hg-10-6-11-1, hg-11-6-3 are the categories the live products already carry.
CATEGORY_TAXONOMY: dict[str, str] = {
    category: f"gid://shopify/TaxonomyCategory/{node}"
    for category, node in {
        "COLORFILL": "ha-1-8",           # Building Consumables > Protective Coatings & Sealants
        "COLORFILLBOXEDKIT": "ha-1-8",
        "TOPSEAL": "ha-1-8",
        "COLORSEAL": "ha-1-8",
        "COLORJOINT": "ha-1-2",          # Building Consumables > Hardware Glue & Adhesives
        "MITREBOND": "ha-1-2",
        "MITREPEN": "ha-1-2",
        "CONTACT": "ha-1-2",
        "CLEANER": "hg-10-6-11-1",       # Household Cleaning Products > All-Purpose Cleaners
        "FLOORING": "ha-2-5",            # Building Materials > Flooring & Carpet
        "BOLTS": "ha-6-14-3",            # Hardware Fasteners > Nuts & Bolts
        "JIGG": "ha-14-10-2",            # Tool Accessories > Jigs > Router Jigs
        "PROTECTOR": "hg-11-6-3",        # Kitchen Appliance Accessories > Cooktop, Oven & Range Accessories
        "SOLVENT": "ha-1-10-1",          # Solvents, Strippers & Thinners > Solvents
        "OUTER": "os-14-1",              # Shipping Supplies > Moving & Shipping Boxes
        "APPLICATOR": "ha-1",            # Hardware > Building Consumables
    }.items()
}

# Sheet Category -> product type (also the product's tag). ColorFill's type drives the
# `colorfill` smart collection.
PRODUCT_TYPE: dict[str, str] = {
    "COLORFILL": "ColorFill", "COLORFILLBOXEDKIT": "ColorFill", "TOPSEAL": "TopSeal",
    "COLORSEAL": "ColorSeal", "COLORJOINT": "ColorJoint", "MITREBOND": "MitreBond",
    "MITREPEN": "MitreBond", "CONTACT": "Adhesive", "CLEANER": "Cleaner", "FLOORING": "Flooring",
    "BOLTS": "Bolts", "JIGG": "Jigs", "PROTECTOR": "Worktop Rods", "SOLVENT": "Solvent",
    "OUTER": "Packaging", "APPLICATOR": "Applicator",
}

# Existing non-ColorFill products: template suffix and option names as they are on the live
# store (read 2026-12-21). The price list has neither; both are kept unchanged.
_SIZE_QTY = ("Size", "Quantity")
EXISTING_SHAPE: dict[str, tuple[str | None, tuple[str, ...]]] = {
    **{f"topseal-cartridge-{c}": ("topseal", _SIZE_QTY) for c in (
        "anthracite", "atlas-white", "black", "cementlux", "clear", "darkbrown", "darkgrey",
        "fossilgrey", "lightoak", "oakwoodmix", "statuario", "taurus", "valenza", "white")},
    "laminate-worktop-daily-cleaner-500ml": ("laminate-cleaner", _SIZE_QTY),
    "super-matte-laminate-cleaner-250ml": ("supermatte-cleaner", _SIZE_QTY),
    "super-matte-laminate-cleaner-500ml-new": ("supermatte-cleaner", _SIZE_QTY),
    "non-aerosol-gloss-250ml": ("gloss-cleaner", _SIZE_QTY),
    "non-aerosol-gloss-500ml": ("gloss-cleaner", _SIZE_QTY),
    "drainer-jig": ("drainer-jig", ("Title",)),
    "butler-sink-jig": (None, ("Title",)),
    "universal-worktop-jig": ("universal-jig", ("Title",)),
    "magic-eraser": ("magic-eraser", ("Title",)),
    "unika-contact-adhesive-80ml": ("contact-adhesive", ("Quantity",)),
    "mitrebond-adhesive-100g-and-activator-400ml": ("mitre", ("Quantity",)),
    "mb-adhesive-50g-and-activator-200ml": ("mitre", ("Quantity",)),
    "easibolt-150mm-worktop-connector-bolts-and-bolt-holders-3-pack": ("easibolt", ("Quantity",)),
    "compact-bolt-50-pack": (None, ("Quantity",)),
    "stainless-steel-style-rods-30cm-x-6": ("worktop-rods", ("Size",)),
}

SEO_TITLE_SUFFIX = " | Unika NZ"
SEO_TITLE_MAX = 60
SEO_DESCRIPTION_MAX = 155
ACRONYMS = {"HPL", "LVT", "UV"}


class CatalogueError(Exception):
    pass


@dataclass
class VariantSpec:
    sku: str
    options: tuple[str, ...]
    store_price: Decimal
    nz_trade: Decimal
    au_trade: Decimal | None
    units: int
    weight_kg: Decimal | None
    barcode: str | None
    multipack_of: str | None  # component SKU when this variant is an outer bundle


@dataclass(kw_only=True)
class ProductSpec:
    handle: str
    title: str
    vendor: str = "Unika"
    product_type: str
    option_names: tuple[str, ...]
    variants: list[VariantSpec]
    status: Literal["ACTIVE", "DRAFT"]
    markets: frozenset[Market]
    metafields: dict[str, str]  # namespace `unika`
    template_suffix: str | None
    tags: tuple[str, ...]
    redirect_from: tuple[str, ...]
    category_gid: str
    seo_title: str
    seo_description: str


class Catalogue(list):
    """list[ProductSpec] plus the problems found in the sheet while building it."""

    def __init__(self, products: Iterable[ProductSpec] = (), warnings: Iterable[str] = ()):
        super().__init__(products)
        self.warnings: list[str] = list(warnings)


# --- text -------------------------------------------------------------------------------

def slug(text: str) -> str:
    """'ColorJoint – Crème' -> 'colorjoint-creme'."""
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")


def title_case(text: str) -> str:
    """'WHITE/GREY MARBLE' -> 'White/Grey Marble'; tokens with digits go lower case ('7MM' -> '7mm')."""
    def word(m):
        w = m.group(0)
        return w.upper() if w.upper() in ACRONYMS else w.capitalize()

    tokens = []
    for token in text.split():
        tokens.append(token.lower() if re.search(r"\d", token) else re.sub(r"[^\W\d_]+", word, token))
    return " ".join(tokens)


def sku_code(supplier_code: str) -> str:
    """Supplier code as it appears in a SKU: spaces and punctuation other than '-' dropped."""
    return re.sub(r"[^A-Za-z0-9-]", "", supplier_code)


# --- prices, weights, data ---------------------------------------------------------------

def money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def au_active(s: Sku) -> bool:
    return s.status_au == "Active"


def nz_active(s: Sku) -> bool:
    return s.status_nz == "Active"


def weight_kg(s: Sku, units: int) -> Decimal | None:
    if s.outer_weight_kg is None:
        return None
    if units == s.pack_qty:
        return s.outer_weight_kg
    return (s.outer_weight_kg * units / s.pack_qty).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)


def new_variant(s: Sku, sku_: str, options: tuple[str, ...], units: int,
                multipack_of: str | None = None) -> VariantSpec:
    """A variant not yet on the store, priced from the Products tab."""
    store = s.retail_nzd_unit if units == 1 else s.wholesale_nzd_outer
    if store is None or s.wholesale_nzd_unit is None:
        raise CatalogueError(f"{s.part_no} {s.supplier_code}: no price on the Products tab")
    au = s.au_trade_aud_unit * units if au_active(s) and s.au_trade_aud_unit is not None else None
    return VariantSpec(
        sku=sku_, options=options, store_price=money(store), nz_trade=money(s.wholesale_nzd_unit * units),
        au_trade=None if au is None else money(au), units=units, weight_kg=weight_kg(s, units),
        barcode=None, multipack_of=multipack_of,
    )


def existing_variant(r: ShopifyRow, s: Sku, options: tuple[str, ...],
                     multipack_of: str | None = None) -> VariantSpec:
    """A variant already on the store: SKU kept, prices from the Shopify prices tab verbatim."""
    return VariantSpec(
        sku=r.sku, options=options, store_price=money(r.new_store_price), nz_trade=money(r.nz_trade),
        au_trade=None if r.au_trade is None else money(r.au_trade), units=r.units,
        weight_kg=weight_kg(s, r.units), barcode=None, multipack_of=multipack_of,
    )


def new_sku(s: Sku, units: int, taken: set[str]) -> str:
    """`<part>-<code>` for a single, `<part>-<code>-<units>` for an outer; `-<units>` is also
    appended when the plain form already belongs to an existing variant (never rename those)."""
    base = f"{s.part_no}-{sku_code(s.supplier_code)}"
    candidate = base if units == 1 and base not in taken else f"{base}-{units}"
    if candidate in taken:
        raise CatalogueError(f"SKU {candidate} for {s.supplier_code} is already in use")
    taken.add(candidate)
    return candidate


def _joined(values: Iterable[str]) -> str:
    return ", ".join(dict.fromkeys(values))


def _num(d: Decimal) -> str:
    return format(d.normalize(), "f")


def metafields(skus: Sequence[Sku]) -> dict[str, str]:
    """`unika.*` metafields; a product made of several parts (ColorFill) lists each part's value."""
    out = {
        "ips_part_no": _joined(s.part_no for s in skus),
        "supplier_code": _joined(s.supplier_code for s in skus),
        "pack_qty": _joined(str(s.pack_qty) for s in skus),
        "unit_size": _joined(s.unit_size for s in skus),
        "dg": _joined("true" if s.dg else "false" for s in skus),
    }
    dims = [s for s in skus if None not in (s.outer_l_cm, s.outer_w_cm, s.outer_h_cm)]
    if dims:
        out["outer_dims_cm"] = _joined(
            "×".join(_num(d) for d in (s.outer_l_cm, s.outer_w_cm, s.outer_h_cm)) for s in dims)
    return out


def unit_size_text(unit_size: str) -> str | None:
    """'25G' -> '25g'; non-measure sizes ('Each', 'BAG') -> None."""
    return unit_size.lower() if re.match(r"^\d", unit_size) else None


def _cut(text: str, limit: int, tail: str = "") -> str:
    if len(text) <= limit:
        return text
    cut = text[: limit - len(tail)].rsplit(" ", 1)[0].rstrip(" -–,.:;(")
    return cut + tail


def seo_title(title: str) -> str:
    return _cut(title, SEO_TITLE_MAX - len(SEO_TITLE_SUFFIX)) + SEO_TITLE_SUFFIX


def seo_description(title: str, product_type: str, size: str | None,
                    matches: Sequence[str] = ()) -> str:
    text = f"{title}. Unika {product_type}"
    if size:
        text += f", {size}"
    if matches:
        text += f", colour-matched for {' and '.join(matches[:2])}"
    text += ". Ex-GST pricing from Unika NZ."
    return _cut(text, SEO_DESCRIPTION_MAX, "…")


def status_and_markets(skus: Sequence[Sku], handle: str, has_image: HasImage):
    nz = any(nz_active(s) for s in skus)
    markets: set[Market] = {"nz", "nz-trade"} if nz else set()
    if any(au_active(s) for s in skus):
        markets.add("au-trade")
    status = "ACTIVE" if nz and has_image(handle) else "DRAFT"
    return status, frozenset(markets)


def make_product(*, handle: str, title: str, skus: Sequence[Sku], option_names: tuple[str, ...],
                 variants: list[VariantSpec], template_suffix: str | None, has_image: HasImage,
                 size: str | None, redirect_from: tuple[str, ...] = (),
                 matches: Sequence[str] = ()) -> ProductSpec:
    category = skus[0].category
    if category not in CATEGORY_TAXONOMY or category not in PRODUCT_TYPE:
        raise CatalogueError(f"{handle}: no taxonomy/product type for sheet category {category!r}")
    product_type = PRODUCT_TYPE[category]
    status, markets = status_and_markets(skus, handle, has_image)
    return ProductSpec(
        handle=handle, title=title, product_type=product_type, option_names=option_names,
        variants=variants, status=status, markets=markets, metafields=metafields(skus),
        template_suffix=template_suffix, tags=(product_type,), redirect_from=redirect_from,
        category_gid=CATEGORY_TAXONOMY[category], seo_title=seo_title(title),
        seo_description=seo_description(title, product_type, size, matches),
    )


# --- non-ColorFill products ------------------------------------------------------------

def is_colorfill(s: Sku) -> bool:
    return s.category in ("COLORFILL", "COLORFILLBOXEDKIT")


def _sku_for(pl: PriceList, r: ShopifyRow) -> Sku:
    try:
        return pl.skus[r.part_no]
    except KeyError:
        raise CatalogueError(f"Shopify prices row {r.sku} ({r.handle}): part no {r.part_no} not on Products tab")


def _existing_products(pl: PriceList, has_image: HasImage) -> list[ProductSpec]:
    by_handle: dict[str, list[ShopifyRow]] = {}
    for r in pl.shopify_rows:
        if not r.handle.startswith("colorfill-"):
            by_handle.setdefault(r.handle, []).append(r)
    out = []
    for handle, rows in by_handle.items():
        if handle not in EXISTING_SHAPE:
            raise CatalogueError(f"existing product {handle!r} has no entry in EXISTING_SHAPE")
        template, option_names = EXISTING_SHAPE[handle]
        s = _sku_for(pl, rows[0])
        single = next((r.sku for r in rows if r.units == 1), None)
        variants = []
        for r in rows:
            options = tuple(r.variant_title.split(" / "))
            if len(options) != len(option_names):
                raise CatalogueError(f"{r.sku}: variant {r.variant_title!r} does not fit options {option_names}")
            variants.append(existing_variant(r, _sku_for(pl, r), options,
                                             single if r.units > 1 else None))
        out.append(make_product(
            handle=handle, title=rows[0].title, skus=[s], option_names=option_names, variants=variants,
            template_suffix=template, has_image=has_image, size=unit_size_text(s.unit_size),
        ))
    return out


def _new_product(s: Sku, has_image: HasImage, taken: set[str]) -> ProductSpec:
    product_type = PRODUCT_TYPE.get(s.category, s.category.title())
    desc = " ".join(s.description.split())
    if s.category == "TOPSEAL":  # added the same way as its sibling colours
        colour = title_case(re.sub(r"\s*\d+\s*ML$", "", desc, flags=re.I))
        title, template = f"TopSeal Cartridge - {colour}", "topseal"
        option_names = ("Size", "Quantity")
        opts = {1: (s.unit_size, "1"), s.pack_qty: (s.unit_size, str(s.pack_qty))}
    else:
        stem = product_type.lower().rstrip("s")
        title = title_case(desc) if stem in desc.lower() else f"{product_type} – {title_case(desc)}"
        template = None
        option_names = ("Pack",)
        opts = {1: ("Single",), s.pack_qty: (f"Outer of {s.pack_qty}",)}
    if s.pack_qty > 1:
        single = new_variant(s, new_sku(s, 1, taken), opts[1], 1)
        outer = new_variant(s, new_sku(s, s.pack_qty, taken), opts[s.pack_qty], s.pack_qty, single.sku)
        variants = [single, outer]
    else:
        option_names = ("Title",)
        variants = [new_variant(s, new_sku(s, 1, taken), ("Default Title",), 1)]
    return make_product(
        handle=slug(title), title=title, skus=[s], option_names=option_names, variants=variants,
        template_suffix=template, has_image=has_image, size=unit_size_text(s.unit_size),
    )


# --- the whole catalogue ----------------------------------------------------------------

def sheet_warnings(pl: PriceList) -> list[str]:
    out = [f"part no {p} is on more than one Products row; the first row was used — fix the sheet"
           for p in pl.duplicate_part_nos]
    out += [f"Shopify prices row {r.sku} ({r.handle}): {r.flag}" for r in pl.shopify_rows if r.flag]
    return out


def build_catalogue(pl: PriceList, has_image: HasImage,
                    laminate_matches: LaminateMatches | None = None) -> Catalogue:
    from tools.catalogue import colorfill  # colorfill builds on the helpers above

    taken = {r.sku for r in pl.shopify_rows}
    products = colorfill.colour_products(pl, has_image, laminate_matches or {}, taken=taken)
    products += _existing_products(pl, has_image)
    existing_parts = {r.part_no for r in pl.shopify_rows}
    handles = {p.handle for p in products}
    for s in pl.skus.values():
        if is_colorfill(s) or s.part_no in existing_parts:
            continue
        p = _new_product(s, has_image, taken)
        if p.handle in handles:
            raise CatalogueError(f"handle {p.handle!r} for {s.supplier_code} is already used")
        handles.add(p.handle)
        products.append(p)
    return Catalogue(products, sheet_warnings(pl))


def _summary(path: Path) -> int:
    pl = load_pricelist(path)
    cat = build_catalogue(pl, lambda _h: True)
    skus = Counter(v.sku for p in cat for v in p.variants)
    repeated = sorted(s for s, n in skus.items() if n > 1)
    status = Counter(p.status for p in cat)
    print(f"products: {len(cat)}  variants: {sum(skus.values())}")
    print(f"ACTIVE: {status['ACTIVE']}  DRAFT: {status['DRAFT']}  (assuming every product has an image)")
    print(f"ColorFill colour products: {sum(p.product_type == 'ColorFill' for p in cat)}")
    print("repeated SKUs: " + (", ".join(repeated) if repeated else "none"))
    for w in cat.warnings:
        print(f"WARNING: {w}")
    return 1 if repeated else 0


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--summary", action="store_true", help="print counts for the price list")
    ap.add_argument("pricelist", nargs="?", default=os.environ.get("UNIKA_PRICELIST"))
    args = ap.parse_args(argv)
    if not args.summary:
        ap.print_help()
        return 2
    if not args.pricelist:
        ap.error("give the price list path or set UNIKA_PRICELIST")
    return _summary(Path(args.pricelist))


if __name__ == "__main__":
    raise SystemExit(main())
