"""ColorFill: one product per colour, pairing the tube (CFnnn) and boxed kit (CBnnn) by code number."""
from __future__ import annotations

import re
from typing import Sequence

from tools.catalogue.model import (
    HasImage, LaminateMatches, ProductSpec, VariantSpec, existing_variant, make_product, new_sku,
    new_variant, slug, title_case,
)
from tools.catalogue.pricelist import PriceList, ShopifyRow, Sku

# Format option value prefix, in display order.
FORMATS = {"COLORFILL": "Tube", "COLORFILLBOXEDKIT": "Boxed kit"}
TUBE_TITLE = re.compile(r"^ColorFill Tube - (.+?) \(\d+-Pack\)$")
BOX_CODE_SUFFIX = re.compile(r"-CB\d+$")


def colour_key(code: str) -> str:
    """'CB319' / 'CF319' -> '319'."""
    m = re.fullmatch(r"C[BF](\d+)", code.strip().upper())
    if not m:
        raise ValueError(f"not a ColorFill code: {code!r}")
    return m.group(1)


def _no_image(_handle: str) -> bool:
    return False


def _colour_name(formats: dict[str, Sku], rows: Sequence[ShopifyRow]) -> str:
    """Storefront name: the live tube title, else the live box variant, else the sheet
    (box description first — it carries distinctions like 'B&Q' that the tube's lacks)."""
    for r in rows:
        if m := TUBE_TITLE.match(r.title):
            return m.group(1)
    for r in rows:
        if r.handle == "colorfill-box":
            return BOX_CODE_SUFFIX.sub("", r.variant_title)
    if box := formats.get("COLORFILLBOXEDKIT"):
        return title_case(box.description)
    return title_case(re.sub(r"\s*25G$", "", formats["COLORFILL"].description, flags=re.I))


def _format_variants(s: Sku, rows: Sequence[ShopifyRow], taken: set[str]) -> list[VariantSpec]:
    fmt = f"{FORMATS[s.category]} {s.unit_size.lower()}"
    existing = {r.units: r for r in rows if r.part_no == s.part_no}
    out: list[VariantSpec] = []
    for units, pack in ((1, "Single"), (s.pack_qty, f"Outer of {s.pack_qty}")):
        multipack_of = out[0].sku if out else None
        if units in existing:
            out.append(existing_variant(existing[units], s, (fmt, pack), multipack_of))
        else:
            out.append(new_variant(s, new_sku(s, units, taken), (fmt, pack), units, multipack_of))
    return out


def colour_products(pl: PriceList, has_image: HasImage = _no_image,
                    laminate_matches: LaminateMatches | None = None, *,
                    taken: set[str] | None = None) -> list[ProductSpec]:
    taken = {r.sku for r in pl.shopify_rows} if taken is None else taken
    laminate_matches = laminate_matches or {}
    colours: dict[str, dict[str, Sku]] = {}
    for s in pl.skus.values():
        if s.category in FORMATS:
            colours.setdefault(colour_key(s.supplier_code), {})[s.category] = s
    cf_rows = [r for r in pl.shopify_rows if r.handle.startswith("colorfill-")]

    products = []
    for key in sorted(colours):
        formats = colours[key]
        skus = [formats[c] for c in FORMATS if c in formats]
        parts = {s.part_no for s in skus}
        rows = [r for r in cf_rows if r.part_no in parts]
        name = _colour_name(formats, rows)
        handle = f"colorfill-{slug(name)}"
        variants = [v for s in skus for v in _format_variants(s, rows, taken)]
        old_tube_handles = tuple(dict.fromkeys(r.handle for r in rows if r.handle.startswith("colorfill-tube-")))
        formats_text = " or ".join(f"{FORMATS[s.category].lower()}" for s in skus)
        products.append(make_product(
            handle=handle, title=f"ColorFill – {name}", skus=skus, option_names=("Format", "Pack"),
            variants=variants, template_suffix="colorfill", has_image=has_image,
            size=f"{skus[0].unit_size.lower()} {formats_text}", redirect_from=old_tube_handles,
            matches=laminate_matches.get(key, ()),
        ))
    handles = [p.handle for p in products]
    if len(set(handles)) != len(handles):
        dupes = sorted({h for h in handles if handles.count(h) > 1})
        raise ValueError(f"ColorFill colours share a handle: {', '.join(dupes)}")
    return products
