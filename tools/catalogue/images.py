"""Product images: which file goes on which product, generated colour swatches, upload-ready files.

`image_map.csv` (handle, drive_file_id, position, alt) is the reviewed record of what Task 8
uploads. Rows exist only for products whose Shopify media is added or replaced: the new
products and the new ColorFill colour products. `drive_file_id` is `generated` for a swatch
drawn from the laminate hex (written to `out/swatches/<handle>.png`).

    python -m tools.catalogue.images propose    # rewrite image_map.csv from the Drive listing
    python -m tools.catalogue.images swatches   # draw the generated swatches into out/
    python -m tools.catalogue.images missing    # out/missing_images.csv + out/ips_request.md
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import sys
from pathlib import Path
from typing import Iterable, Sequence

from PIL import Image, ImageDraw, ImageFont

from tools.catalogue.model import EXISTING_SHAPE, ProductSpec

HERE = Path(__file__).parent
IMAGE_MAP = HERE / "image_map.csv"
OUT = HERE / "out"
SWATCH_DIR = OUT / "swatches"
DRIVE_DIR = OUT / "drive"
FIELDS = ("handle", "drive_file_id", "position", "alt")

GENERATED = "generated"
MAX_SIDE = 2048
JPEG_QUALITY = 85
IPS_EMAIL = "eu.sales@ipsadhesives.com"

# The shared ColorFill pack shot every new colour starts with (Drive "COLORFILL PRODUCT SHOT.jpg").
SHARED_PACK_SHOT = "1eBvvWHU0_92PNAf47YwFtHdLzXymy3gU"

# Existing colours whose Drive "- 2.jpg" swatch carries wrong text (Polar White says CF050,
# Oak Woodmix says "Wookmix", Walnut says "Walnut BB", Linear Oak drops "Effect"): their
# swatch is generated from the hex like a new colour's. Pack shot and box rows are kept.
REGENERATE_SWATCH = {"colorfill-polar-white", "colorfill-oak-woodmix", "colorfill-walnut",
                     "colorfill-linear-oak-effect"}

# Their Drive box swatches carry the same wrong names, so those box images are dropped.
SKIP_BOX_IMAGE = {"colorfill-walnut", "colorfill-linear-oak-effect"}

# Hand-picked matches for new non-ColorFill products (Drive title -> product handle). Everything
# else on Drive is either already live, shared across colours (ColorSeal), or ambiguous
# (e.g. "Pipe Roses x2 Oak" is two roses; the product is a pack of 4) and is left unmapped.
MANUAL_MATCHES: dict[str, list[str]] = {
    "unika-easy-shine-floor-cleaner": ["EasyShine NEW.jpg"],
    "flooring-unika-floor-fitting-kit": ["Laminate Floor Fitting Kit.jpg"],
    "flooring-lvt-floor-fitters-kit": ["LVT FLOOR FITTING KIT PACK SHOT.jpg"],
    "flooring-click-guard-gel-125ml-tube": ["CLICKGUARD_02.jpeg"],
    "glue-applicator-for-colour-fill-tube": ["COLORFILL APPLICATOR.jpg"],
}


# --- the map ----------------------------------------------------------------------------

def load_map(path: Path = IMAGE_MAP) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def has_image(handle: str, *, map_path: Path = IMAGE_MAP, swatch_dir: Path = SWATCH_DIR) -> bool:
    """True when the product will have at least one image: a Drive file is mapped, a generated
    swatch exists, or it is a live product whose Shopify media is kept as it is."""
    if handle in EXISTING_SHAPE:
        return True
    for row in load_map(map_path):
        if row["handle"] != handle:
            continue
        if row["drive_file_id"] != GENERATED or (swatch_dir / f"{handle}.png").exists():
            return True
    return False


def write_map(rows: Iterable[dict[str, str]], path: Path = IMAGE_MAP) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


# --- alt text ---------------------------------------------------------------------------

def _colour_name(spec: ProductSpec) -> str:
    return spec.title.split("–", 1)[-1].strip()


def alt_text(spec: ProductSpec, position: int) -> str:
    if spec.product_type == "ColorFill":
        colour = f"ColorFill {_colour_name(spec)}"
        return {
            1: f"{colour}, 25g tube with applicator",
            2: f"{colour} colour swatch",
            3: f"{colour} boxed kit colour swatch",
        }.get(position, f"{colour} – image {position}")
    return spec.title if position == 1 else f"{spec.title} – image {position}"


# --- generated swatches -----------------------------------------------------------------

def _rgb(hex_: str) -> tuple[int, int, int]:
    h = hex_.strip().lstrip("#")
    if len(h) != 6:
        raise ValueError(f"not a #rrggbb colour: {hex_!r}")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _font(px: int) -> ImageFont.ImageFont:
    for name in ("HelveticaNeue.ttc", "Helvetica.ttc", "Arial Narrow.ttf", "Arial.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(name, px)
        except OSError:
            continue
    return ImageFont.load_default(px)


def swatch_png(hex: str, size: int = 2048, *, name: str | None = None, code: str | None = None) -> bytes:
    """A solid `hex` square in the style of the existing "- 2.jpg" swatches: colour name and
    code bottom-left, "Actual colour may differ" bottom-right, text white on dark colours and
    charcoal on light ones. The centre is always the pure colour."""
    rgb = _rgb(hex)
    im = Image.new("RGB", (size, size), rgb)
    if name or code:
        luminance = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
        ink = (255, 255, 255) if luminance < 140 else (51, 51, 51)
        draw = ImageDraw.Draw(im)
        pad, big, small = size * 0.02, int(size * 0.075), int(size * 0.017)
        if code:
            draw.text((pad, size - pad), code, font=_font(big), fill=ink, anchor="ld")
        if name:
            draw.text((pad, size - pad - big * 1.15), name, font=_font(big), fill=ink, anchor="ld")
        draw.text((size - pad, size - pad * 1.2), "Actual colour may differ", font=_font(small),
                  fill=ink, anchor="rd")
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


def fetch_colorfill_hexes() -> dict[str, str]:
    """ColorFill code ('CF402') -> hex, from the reference metaobjects behind every laminate."""
    from tools.catalogue.shopify import gql

    query = """query($after: String) { metaobjects(type: "laminates", first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { fields { key reference { ... on Metaobject { fields { key value } } } } } } }"""
    hexes: dict[str, str] = {}
    after = None
    while True:
        page = gql(query, {"after": after})["metaobjects"]
        for node in page["nodes"]:
            for field in node["fields"]:
                ref = field["reference"]
                if field["key"] != "reference" or not ref:
                    continue
                values = {f["key"]: (f["value"] or "").strip() for f in ref["fields"]}
                code, hex_ = values.get("colorfill_code", "").upper(), values.get("colorfill_hex", "")
                if code and hex_:
                    hexes.setdefault(code, hex_)
        if not page["pageInfo"]["hasNextPage"]:
            return hexes
        after = page["pageInfo"]["endCursor"]


def colorfill_code(spec: ProductSpec) -> str:
    """'CF402' for the colour product whose supplier codes are 'CF402, CB402'."""
    for code in spec.metafields["supplier_code"].split(", "):
        if code.startswith("CF"):
            return code
    raise ValueError(f"{spec.handle}: no CF code in {spec.metafields['supplier_code']!r}")


# --- upload-ready files -----------------------------------------------------------------

def prepare(src: Path, dst: Path) -> Path:
    """Square canvas on white, longest side at most 2048px, JPEG q85, no EXIF."""
    with Image.open(src) as opened:
        im = opened.convert("RGBA")
    flat = Image.new("RGB", im.size, (255, 255, 255))
    flat.paste(im, mask=im.getchannel("A"))
    if max(flat.size) > MAX_SIDE:
        flat.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    side = max(flat.size)
    canvas = Image.new("RGB", (side, side), (255, 255, 255))
    canvas.paste(flat, ((side - flat.width) // 2, (side - flat.height) // 2))
    dst.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(dst, format="JPEG", quality=JPEG_QUALITY)
    return dst


# --- proposing the map ------------------------------------------------------------------

def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", text.lower().replace("&", "and"))


def _drive_ids(drive_listing: dict) -> dict[str, str]:
    return {f["title"]: f["id"] for f in drive_listing["files"] if f["mimeType"] in ("image/jpeg", "image/png")}


def propose_rows(catalogue: Sequence[ProductSpec], drive_listing: dict) -> list[dict[str, str]]:
    """image_map rows: ColorFill colours by filename, then the hand-picked other products.

    A colour with a Drive "- 1.jpg" pack shot gets that, its "- 2.jpg" swatch and its box
    swatch. Every other ColorFill colour gets the shared pack shot and a generated swatch
    (the swatch row is written either way; `has_image` ignores it until the file exists)."""
    ids = _drive_ids(drive_listing)
    tubes = {}
    for title in ids:
        if m := re.fullmatch(r"ColorFill Tube - (.+?) \(\d+-Pack\) - (\d)\.jpg", title):
            tubes[(_norm(m.group(1)), int(m.group(2)))] = title
    boxes = {_norm(m.group(1)): title for title in ids
             if (m := re.fullmatch(r"ColorFill Box - (.+)\.jpg", title))}

    rows: list[dict[str, str]] = []

    def add(spec: ProductSpec, file_id: str, position: int) -> None:
        rows.append({"handle": spec.handle, "drive_file_id": file_id, "position": str(position),
                     "alt": alt_text(spec, position)})

    for spec in catalogue:
        if spec.product_type == "ColorFill":
            key = _norm(_colour_name(spec))
            if (key, 1) in tubes:
                add(spec, ids[tubes[(key, 1)]], 1)
                if spec.handle in REGENERATE_SWATCH:
                    add(spec, GENERATED, 2)
                elif (key, 2) in tubes:
                    add(spec, ids[tubes[(key, 2)]], 2)
                if key in boxes and spec.handle not in SKIP_BOX_IMAGE:
                    add(spec, ids[boxes[key]], 3)
            else:
                add(spec, SHARED_PACK_SHOT, 1)
                add(spec, GENERATED, 2)
        elif spec.handle in MANUAL_MATCHES:
            for position, title in enumerate(MANUAL_MATCHES[spec.handle], 1):
                add(spec, ids[title], position)
    return rows


def write_swatches(catalogue: Sequence[ProductSpec], hexes: dict[str, str],
                   swatch_dir: Path = SWATCH_DIR, map_path: Path = IMAGE_MAP) -> tuple[list[str], list[str]]:
    """Draw a swatch for every map row marked `generated`. Returns (written handles, handles
    with no hex); a colour with no hex gets no swatch, so has_image stays False for it."""
    wanted = {r["handle"] for r in load_map(map_path) if r["drive_file_id"] == GENERATED}
    written, no_hex = [], []
    swatch_dir.mkdir(parents=True, exist_ok=True)
    for spec in catalogue:
        if spec.handle not in wanted:
            continue
        code = colorfill_code(spec)
        if code not in hexes:
            no_hex.append(spec.handle)
            continue
        (swatch_dir / f"{spec.handle}.png").write_bytes(
            swatch_png(hexes[code], name=_colour_name(spec), code=code))
        written.append(spec.handle)
    return written, no_hex


# --- what is still missing --------------------------------------------------------------

def missing_rows(catalogue: Sequence[ProductSpec], skus: dict, live_handles: set[str],
                 **kw) -> list[dict[str, str]]:
    """One row per IPS part of every new product that has no image."""
    rows = []
    for spec in catalogue:
        if spec.handle in live_handles or has_image(spec.handle, **kw):
            continue
        for part_no in spec.metafields["ips_part_no"].split(", "):
            sku = skus[part_no]
            rows.append({"handle": spec.handle, "part_no": part_no, "supplier_code": sku.supplier_code,
                         "description": " ".join(sku.description.split())})
    return rows


def ips_request(rows: Sequence[dict[str, str]]) -> str:
    lines = [f"{r['part_no']:<10} {r['supplier_code']:<14} {r['description']}" for r in rows]
    return f"""To: {IPS_EMAIL}
Subject: Product images and EAN barcodes for the Unika NZ / AU price list

Hello,

We are loading the Unika range into our new NZ and AU web store and are missing product images for the items below. Could you please send us a pack shot for each of them: at least 2000px on the long side, on a white background?

{"Part no    Supplier code  Description"}
{chr(10).join(lines)}

Could you also send the EAN barcode for every SKU on the price list, so we can add them to our product records?

Thank you, we really appreciate your help.

Kind regards,
the Unika NZ team
"""


# --- command line -----------------------------------------------------------------------

def _catalogue():
    from tools.catalogue.model import build_catalogue
    from tools.catalogue.pricelist import load_pricelist

    path = os.environ.get("UNIKA_PRICELIST")
    if not path:
        sys.exit("set UNIKA_PRICELIST to the price list path")
    pl = load_pricelist(Path(path))
    return pl, build_catalogue(pl, lambda _handle: False)


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=("propose", "swatches", "missing"))
    ap.add_argument("--drive-listing", type=Path, help="Drive folder listing JSON ({'files': [...]}) for `propose`")
    args = ap.parse_args(argv)
    pl, catalogue = _catalogue()

    if args.command == "propose":
        if not args.drive_listing:
            ap.error("propose needs --drive-listing")
        rows = propose_rows(catalogue, json.loads(args.drive_listing.read_text()))
        write_map(rows)
        print(f"wrote {len(rows)} rows for {len({r['handle'] for r in rows})} products to {IMAGE_MAP}")
    elif args.command == "swatches":
        written, no_hex = write_swatches(catalogue, fetch_colorfill_hexes())
        print(f"swatches written: {len(written)}")
        print(f"colours with no hex (no swatch, no image): {', '.join(no_hex) or 'none'}")
    else:
        rows = missing_rows(catalogue, pl.skus, {r.handle for r in pl.shopify_rows})
        OUT.mkdir(exist_ok=True)
        with (OUT / "missing_images.csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=("handle", "part_no", "supplier_code", "description"),
                               lineterminator="\n")
            w.writeheader()
            w.writerows(rows)
        (OUT / "ips_request.md").write_text(ips_request(rows), encoding="utf-8")
        print(f"{len(rows)} parts across {len({r['handle'] for r in rows})} products have no image")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
