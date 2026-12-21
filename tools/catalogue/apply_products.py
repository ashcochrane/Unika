"""Create the catalogue's new products as DRAFT, and sync data fields on the kept live products.

New products (catalogue handles not on the store):
- `productSet` keyed by handle, status DRAFT whatever the spec says (Task 11 publishes).
- Every variant: inventory tracked, policy DENY, `available` set at Maungaturoto Warehouse and
  Australia Warehouse from `out/stock.csv` (sku, location, qty), else 0.
- Images from `image_map.csv` in position order, prepared to JPEG, staged with
  `stagedUploadsCreate` and attached as `productSet` files with their alt text.
- Each outer variant with `multipack_of` becomes a fixed bundle of its single (quantity = units)
  via `productVariantRelationshipBulkUpdate`. If Shopify refuses, the outer stays a normal
  tracked variant and is listed in `out/multipacks_pending.csv`; the run carries on.
- ColorFill colour products are created even though their SKUs also live on the old
  `colorfill-tube-*` / `colorfill-box` products; those old products are never touched here.

Kept live products (catalogue handles already on the store, except `magic-eraser` and old
ColorFill products): only vendor, product type, category (only where the live one is missing or
broader), SEO, `unika.*` metafields, missing tags (added, never removed) and variant weights are
written, and only where they differ. Never
status, price, SKU, options, media or inventory quantities.

    python -m tools.catalogue.apply_products                  # dry run: print the plan
    python -m tools.catalogue.apply_products --apply --limit 1 --handle <handle>
    python -m tools.catalogue.apply_products --apply
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import urllib.request
import uuid
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Callable, Sequence

from tools.catalogue.diff import diff
from tools.catalogue.images import DRIVE_DIR, GENERATED, OUT, SWATCH_DIR, load_map, prepare
from tools.catalogue.model import ProductSpec
from tools.catalogue.shopify import ShopifyError, snapshot_name
from tools.catalogue.store import LiveLocation, LiveProduct, StoreState

NZ_LOCATION = "Maungaturoto Warehouse"
AU_LOCATION = "Australia Warehouse"
LOCATION_NAMES = (NZ_LOCATION, AU_LOCATION)
NAMESPACE = "unika"
METAFIELD_TYPE = "single_line_text_field"  # no `unika` definitions exist on the store
NEVER_SYNC = {"magic-eraser"}  # drafted in Task 11
OLD_COLORFILL_PREFIXES = ("colorfill-tube-", "colorfill-box")
STOCK_CSV = OUT / "stock.csv"
PENDING_CSV = OUT / "multipacks_pending.csv"
PREPARED_DIR = OUT / "prepared"
PENDING_FIELDS = ("handle", "outer_sku", "single_sku", "qty", "reason")

Gql = Callable[..., dict]
Upload = Callable[[dict, Path], None]

# Every operation below was validated with the Shopify AI Toolkit validator (admin 2026-10),
# also with literal inputs to check the input field names.
PRODUCT_SET = """mutation ProductSet($identifier: ProductSetIdentifiers!, $input: ProductSetInput!) {
  productSet(identifier: $identifier, input: $input, synchronous: true) {
    product { id handle status variants(first: 100) { nodes { id sku } } media(first: 50) { nodes { id alt status } } }
    userErrors { field message code }
  }
}"""

STAGED_UPLOADS = """mutation StagedUploads($input: [StagedUploadInput!]!) {
  stagedUploadsCreate(input: $input) {
    stagedTargets { url resourceUrl parameters { name value } }
    userErrors { field message }
  }
}"""

MULTIPACK = """mutation Multipack($input: [ProductVariantRelationshipUpdateInput!]!) {
  productVariantRelationshipBulkUpdate(input: $input) {
    parentProductVariants { id sku price requiresComponents productVariantComponents(first: 5) { nodes { quantity productVariant { id sku } } } }
    userErrors { field message code }
  }
}"""

PRODUCT_UPDATE = """mutation SyncProduct($product: ProductUpdateInput!) {
  productUpdate(product: $product) { product { id } userErrors { field message } }
}"""

TAGS_ADD = """mutation AddTags($id: ID!, $tags: [String!]!) {
  tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } }
}"""

VARIANT_WEIGHTS = """mutation SyncWeights($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id } userErrors { field message code }
  }
}"""

LIVE_DATA = """query LiveData($handle: String!) {
  productByIdentifier(identifier: { handle: $handle }) {
    id handle status vendor productType category { id } tags seo { title description }
    metafields(first: 20, namespace: "unika") { nodes { key type value } }
    variants(first: 100) { nodes { id sku price inventoryItem { measurement { weight { value unit } } } } }
  }
}"""

VERIFY = """query Verify($handle: String!) {
  productByIdentifier(identifier: { handle: $handle }) {
    id handle status vendor productType templateSuffix category { id } tags seo { title description }
    metafields(first: 20, namespace: "unika") { nodes { key type value } }
    media(first: 20) { nodes { alt status mediaContentType } }
    variants(first: 100) { nodes { sku price inventoryPolicy requiresComponents
      productVariantComponents(first: 5) { nodes { quantity productVariant { sku } } }
      inventoryItem { tracked measurement { weight { value unit } }
        inventoryLevels(first: 5) { nodes { location { name } quantities(names: ["available"]) { name quantity } } } } } }
  }
}"""

COUNTS = """query Counts { active: productsCount(query: "status:active", limit: null) { count } draft: productsCount(query: "status:draft", limit: null) { count } }"""

KG_PER_UNIT = {"KILOGRAMS": Decimal("1"), "GRAMS": Decimal("0.001"), "POUNDS": Decimal("0.45359237"),
               "OUNCES": Decimal("0.028349523125")}


class ApplyProductsError(Exception):
    pass


# --- plan -------------------------------------------------------------------------------

@dataclass
class Plan:
    creates: list[ProductSpec]
    syncs: list[tuple[ProductSpec, LiveProduct]]
    locations: dict[str, str]  # location name -> id


def location_ids(locations: Sequence[LiveLocation]) -> dict[str, str]:
    by_name = {loc.name: loc.id for loc in locations}
    missing = [n for n in LOCATION_NAMES if n not in by_name]
    if missing:
        raise ApplyProductsError(f"location(s) not on the store: {', '.join(missing)}")
    return {n: by_name[n] for n in LOCATION_NAMES}


def _syncable(handle: str) -> bool:
    return handle not in NEVER_SYNC and not handle.startswith(OLD_COLORFILL_PREFIXES)


def plan(catalogue: Sequence[ProductSpec], store: StoreState, *, handles: Sequence[str] = (),
         limit: int | None = None) -> Plan:
    """Creates are the diff's create_products (keyed by handle, so a rerun creates nothing);
    `handles`/`limit` narrow the creates only."""
    locations = location_ids(store.locations)
    creates = diff(catalogue, store).create_products
    if handles:
        creates = [s for s in creates if s.handle in handles]
    if limit is not None:
        creates = creates[:limit]
    live = {p.handle: p for p in store.products}
    syncs = [(s, live[s.handle]) for s in catalogue if s.handle in live and _syncable(s.handle)]
    return Plan(creates=creates, syncs=syncs, locations=locations)


# --- stock ------------------------------------------------------------------------------

def load_stock(path: Path, locations: Sequence[LiveLocation]) -> dict[tuple[str, str], int]:
    """(sku, location id) -> available quantity from the owner's stock.csv; {} when absent."""
    if not path.exists():
        return {}
    by_name = {loc.name.casefold(): loc.id for loc in locations}
    stock = {}
    with path.open(newline="", encoding="utf-8") as f:
        for n, row in enumerate(csv.DictReader(f), 2):
            loc = by_name.get(row["location"].strip().casefold())
            if loc is None:
                raise ApplyProductsError(f"{path}:{n}: unknown location {row['location']!r}")
            stock[(row["sku"].strip(), loc)] = int(row["qty"])
    return stock


# --- new products -----------------------------------------------------------------------

def _metafields(spec: ProductSpec, keys=None) -> list[dict]:
    return [{"namespace": NAMESPACE, "key": k, "type": METAFIELD_TYPE, "value": v}
            for k, v in spec.metafields.items() if keys is None or k in keys]


def _weight(kg: Decimal) -> dict:
    return {"weight": {"value": float(kg), "unit": "KILOGRAMS"}}


def product_set_input(spec: ProductSpec, locations: dict[str, str], stock: dict[tuple[str, str], int],
                      files: Sequence[dict] = ()) -> dict:
    values = [list(dict.fromkeys(v.options[i] for v in spec.variants)) for i in range(len(spec.option_names))]
    variants = []
    for v in spec.variants:
        item = {"tracked": True}
        if v.weight_kg is not None:
            item["measurement"] = _weight(v.weight_kg)
        variants.append({
            "optionValues": [{"optionName": n, "name": o} for n, o in zip(spec.option_names, v.options)],
            "sku": v.sku,
            "price": str(v.store_price),
            "inventoryPolicy": "DENY",
            "inventoryItem": item,
            "inventoryQuantities": [{"locationId": loc, "name": "available", "quantity": stock.get((v.sku, loc), 0)}
                                    for loc in (locations[n] for n in LOCATION_NAMES)],
        })
    inp = {
        "handle": spec.handle, "title": spec.title, "status": "DRAFT", "vendor": spec.vendor,
        "productType": spec.product_type, "category": spec.category_gid, "tags": list(spec.tags),
        "seo": {"title": spec.seo_title, "description": spec.seo_description},
        "metafields": _metafields(spec),
        "productOptions": [{"name": n, "position": i, "values": [{"name": x} for x in values[i - 1]]}
                           for i, n in enumerate(spec.option_names, 1)],
        "variants": variants,
    }
    if spec.template_suffix:
        inp["templateSuffix"] = spec.template_suffix
    if files:
        inp["files"] = list(files)
    return inp


def image_sources(spec: ProductSpec, rows: Sequence[dict], *, drive_dir: Path = DRIVE_DIR,
                  swatch_dir: Path = SWATCH_DIR) -> list[tuple[Path, str]]:
    """(source file, alt) for the product's image_map rows, in position order. A generated swatch
    that was never drawn (no hex) is skipped, as `has_image` does; a missing Drive file raises."""
    out = []
    for row in sorted((r for r in rows if r["handle"] == spec.handle), key=lambda r: int(r["position"])):
        if row["drive_file_id"] == GENERATED:
            path = swatch_dir / f"{spec.handle}.png"
            if path.exists():
                out.append((path, row["alt"]))
            continue
        found = sorted(drive_dir.glob(f"{row['drive_file_id']}.*"))
        if not found:
            raise ApplyProductsError(f"{spec.handle}: Drive file {row['drive_file_id']} not in {drive_dir}")
        out.append((found[0], row["alt"]))
    return out


def http_upload(target: dict, path: Path) -> None:
    """POST a file to a staged upload target as multipart/form-data."""
    boundary = uuid.uuid4().hex
    parts = []
    for p in target["parameters"]:
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{p["name"]}"\r\n\r\n'
                     f'{p["value"]}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\n'
                 f"Content-Type: image/jpeg\r\n\r\n".encode() + path.read_bytes() + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    req = urllib.request.Request(target["url"], data=b"".join(parts), method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        if resp.status not in (200, 201, 204):
            raise ApplyProductsError(f"upload of {path.name} failed: HTTP {resp.status}")


def upload_images(gql: Gql, spec: ProductSpec, sources: Sequence[tuple[Path, str]], *, upload: Upload,
                  prepared_dir: Path) -> list[dict]:
    if not sources:
        return []
    prepared = [(prepare(src, prepared_dir / f"{spec.handle}-{i}.jpg"), alt) for i, (src, alt) in enumerate(sources, 1)]
    data = gql(STAGED_UPLOADS, {"input": [
        {"resource": "IMAGE", "filename": p.name, "mimeType": "image/jpeg", "httpMethod": "POST",
         "fileSize": str(p.stat().st_size)} for p, _alt in prepared]}, mutation=True)
    targets = data["stagedUploadsCreate"]["stagedTargets"]
    files = []
    for (path, alt), target in zip(prepared, targets, strict=True):
        upload(target, path)
        files.append({"originalSource": target["resourceUrl"], "alt": alt, "contentType": "IMAGE",
                      "filename": path.name})
    return files


def multipack_input(spec: ProductSpec, variant_ids: dict[str, str]) -> list[dict]:
    skus = {v.sku for v in spec.variants}
    out = []
    for v in spec.variants:
        if not v.multipack_of:
            continue
        if v.multipack_of not in skus:
            raise ApplyProductsError(f"{spec.handle}: {v.sku} is a multipack of {v.multipack_of}, "
                                     "which is not a variant of the same product")
        # FIXED: by default Shopify re-prices the parent as the sum of its components.
        out.append({"parentProductVariantId": variant_ids[v.sku],
                    "priceInput": {"calculation": "FIXED", "price": str(v.store_price)},
                    "productVariantRelationshipsToCreate": [{"id": variant_ids[v.multipack_of], "quantity": v.units}]})
    return out


def _write_pending(path: Path, rows: Sequence[dict]) -> None:
    existing = []
    if path.exists():
        with path.open(newline="", encoding="utf-8") as f:
            existing = list(csv.DictReader(f))
    keys = {(r["handle"], r["outer_sku"]) for r in rows}
    merged = [r for r in existing if (r["handle"], r["outer_sku"]) not in keys] + list(rows)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=PENDING_FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(merged)


def link_multipacks(gql: Gql, spec: ProductSpec, variant_ids: dict[str, str], pending_path: Path) -> str:
    inp = multipack_input(spec, variant_ids)
    if not inp:
        return "no multipacks"
    try:
        gql(MULTIPACK, {"input": inp}, mutation=True)
        return f"{len(inp)} multipack bundle(s) linked"
    except ShopifyError as e:  # the ruled fallback: the outer stays a normal tracked variant
        _write_pending(pending_path, [
            {"handle": spec.handle, "outer_sku": v.sku, "single_sku": v.multipack_of, "qty": str(v.units),
             "reason": str(e)} for v in spec.variants if v.multipack_of])
        return f"multipacks PENDING ({e})"


def create_product(gql: Gql, spec: ProductSpec, locations: dict[str, str], stock: dict, files: Sequence[dict]
                   ) -> dict[str, str]:
    inp = product_set_input(spec, locations, stock, files)
    product = gql(PRODUCT_SET, {"identifier": {"handle": spec.handle}, "input": inp},
                  mutation=True)["productSet"]["product"]
    if product["status"] != "DRAFT":
        raise ApplyProductsError(f"{spec.handle} came back {product['status']}, not DRAFT")
    return {v["sku"]: v["id"] for v in product["variants"]["nodes"]}


# --- kept live products -----------------------------------------------------------------

@dataclass
class SyncChanges:
    product: dict  # ProductUpdateInput: id plus the differing data fields
    tags: list[str] = field(default_factory=list)
    weights: list[dict] = field(default_factory=list)

    def is_empty(self) -> bool:
        return len(self.product) == 1 and not self.tags and not self.weights


def _kg(weight: dict | None) -> Decimal | None:
    if not weight or weight.get("value") is None:
        return None
    kg = Decimal(str(weight["value"])) * KG_PER_UNIT[weight["unit"]]
    return kg.quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)


def _refines(wanted: str, live: str | None) -> bool:
    """Set the category only where the live product has none or a broader one: a category the
    owner picked on a live product (and its category attributes) is never swapped sideways."""
    if live is None:
        return True
    node = lambda gid: gid.rsplit("/", 1)[-1]
    return node(wanted).startswith(node(live) + "-")


def sync_changes(spec: ProductSpec, live: dict) -> SyncChanges:
    product: dict = {"id": live["id"]}
    if live["vendor"] != spec.vendor:
        product["vendor"] = spec.vendor
    if live["productType"] != spec.product_type:
        product["productType"] = spec.product_type
    if _refines(spec.category_gid, (live.get("category") or {}).get("id")):
        product["category"] = spec.category_gid
    seo = live.get("seo") or {}
    if (seo.get("title"), seo.get("description")) != (spec.seo_title, spec.seo_description):
        product["seo"] = {"title": spec.seo_title, "description": spec.seo_description}
    live_mf = {n["key"]: n["value"] for n in live["metafields"]["nodes"]}
    changed = {k for k, v in spec.metafields.items() if live_mf.get(k) != v}
    if changed:
        product["metafields"] = _metafields(spec, changed)
    tags = [t for t in spec.tags if t not in live["tags"]]
    by_sku = {v.sku: v for v in spec.variants}
    weights = []
    for lv in live["variants"]["nodes"]:
        want = by_sku.get(lv["sku"])
        if want is None or want.weight_kg is None:
            continue
        if _kg((lv.get("inventoryItem") or {}).get("measurement", {}).get("weight")) != \
                want.weight_kg.quantize(Decimal("0.001")):
            weights.append({"id": lv["id"], "inventoryItem": {"measurement": _weight(want.weight_kg)}})
    return SyncChanges(product=product, tags=tags, weights=weights)


def apply_sync(gql: Gql, changes: SyncChanges) -> None:
    pid = changes.product["id"]
    if len(changes.product) > 1:
        gql(PRODUCT_UPDATE, {"product": changes.product}, mutation=True)
    if changes.tags:
        gql(TAGS_ADD, {"id": pid, "tags": changes.tags}, mutation=True)
    if changes.weights:
        gql(VARIANT_WEIGHTS, {"productId": pid, "variants": changes.weights}, mutation=True)


def describe_sync(changes: SyncChanges) -> str:
    parts = [k for k in changes.product if k != "id"]
    if "metafields" in changes.product:
        parts[parts.index("metafields")] = "metafields " + ",".join(m["key"] for m in changes.product["metafields"])
    if changes.tags:
        parts.append(f"add tags {changes.tags}")
    if changes.weights:
        parts.append(f"{len(changes.weights)} variant weight(s)")
    return "; ".join(parts) or "in shape"


def fetch_live(gql: Gql, handle: str) -> dict:
    return gql(LIVE_DATA, {"handle": handle})["productByIdentifier"]


# --- apply ------------------------------------------------------------------------------

def apply(p: Plan, gql: Gql, *, locations: dict[str, str], stock: dict, image_rows: Sequence[dict],
          pending_path: Path = PENDING_CSV, upload: Upload = http_upload, prepared_dir: Path = PREPARED_DIR,
          drive_dir: Path = DRIVE_DIR, swatch_dir: Path = SWATCH_DIR,
          live_data: dict[str, dict] | None = None) -> None:
    """Creates first, then syncs. Stops at the first error (except a refused multipack)."""
    sources = {s.handle: image_sources(s, image_rows, drive_dir=drive_dir, swatch_dir=swatch_dir)
               for s in p.creates}  # every image checked before the first write
    for spec in p.creates:
        files = upload_images(gql, spec, sources[spec.handle], upload=upload, prepared_dir=prepared_dir)
        variant_ids = create_product(gql, spec, locations, stock, files)
        note = link_multipacks(gql, spec, variant_ids, pending_path)
        print(f"created DRAFT {spec.handle}: {len(variant_ids)} variants, {len(files)} images, {note}")
    for spec, _live in p.syncs:
        live = (live_data or {}).get(spec.handle) or fetch_live(gql, spec.handle)
        changes = sync_changes(spec, live)
        if not changes.is_empty():
            apply_sync(gql, changes)
            print(f"synced {spec.handle}: {describe_sync(changes)}")


# --- command line -----------------------------------------------------------------------

def _describe_create(spec: ProductSpec, n_images: int) -> list[str]:
    lines = [f"CREATE DRAFT {spec.handle} — {spec.title} ({spec.product_type}, spec {spec.status}, "
             f"template {spec.template_suffix or '-'}, {n_images} images)"]
    for v in spec.variants:
        mp = f", multipack of {v.multipack_of} x{v.units}" if v.multipack_of else ""
        lines.append(f"    {v.sku} {' / '.join(v.options)} ${v.store_price} {v.weight_kg or '-'}kg{mp}")
    return lines


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="write to the store (default: print the plan)")
    ap.add_argument("--limit", type=int, help="create at most N new products (syncs are skipped)")
    ap.add_argument("--handle", action="append", default=[], help="create only this handle (repeatable)")
    ap.add_argument("pricelist", nargs="?", default=os.environ.get("UNIKA_PRICELIST"))
    args = ap.parse_args(argv)
    if not args.pricelist:
        ap.error("give the price list path or set UNIKA_PRICELIST")

    from tools.catalogue.images import has_image
    from tools.catalogue.model import build_catalogue
    from tools.catalogue.pricelist import load_pricelist
    from tools.catalogue.shopify import gql, snapshot
    from tools.catalogue.store import fetch_laminate_matches, fetch_store

    store = fetch_store()
    catalogue = build_catalogue(load_pricelist(Path(args.pricelist)), has_image, fetch_laminate_matches())
    p = plan(catalogue, store, handles=args.handle, limit=args.limit)
    if args.limit is not None or args.handle:
        p.syncs = []  # a narrowed run only creates
    stock = load_stock(STOCK_CSV, store.locations)
    rows = load_map()
    print(f"stock.csv: {'%d rows' % len(stock) if stock else 'absent — new variants start at 0'}")
    for spec in p.creates:
        print("\n".join(_describe_create(spec, len(image_sources(spec, rows)))))
    live_data = {s.handle: fetch_live(gql, s.handle) for s, _ in p.syncs}
    for spec, _ in p.syncs:
        print(f"SYNC {spec.handle}: {describe_sync(sync_changes(spec, live_data[spec.handle]))}")
    print(f"creates: {len(p.creates)}  syncs: {len(p.syncs)}")
    if not args.apply:
        return 0

    before = gql(COUNTS)
    path = snapshot(snapshot_name("apply_products"), {
        "store": store.to_dict(), "sync_live": live_data, "creates": [s.handle for s in p.creates]})
    print(f"snapshot: {path}")
    print(f"before: active {before['active']['count']}, draft {before['draft']['count']}")
    apply(p, gql, locations=p.locations, stock=stock, image_rows=rows, live_data=live_data)
    after = gql(COUNTS)
    print(f"after: active {after['active']['count']}, draft {after['draft']['count']}")
    if after["active"]["count"] != before["active"]["count"]:
        print("WARNING: the ACTIVE product count changed")
        return 1
    if len(p.creates) <= 3:
        for spec in p.creates:
            print(json.dumps(gql(VERIFY, {"handle": spec.handle}), indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
