"""Go live: put the new catalogue's prices, stock and products live, one phase per run.

    python -m tools.catalogue.apply_golive --phase prices              # dry run (default)
    python -m tools.catalogue.apply_golive --phase stock
    python -m tools.catalogue.apply_golive --phase publish --zero-stock sold-out|hold
    python -m tools.catalogue.apply_golive --phase redirects
    python -m tools.catalogue.apply_golive --phase retire
    ... --apply                                                        # write to the store

Run the phases in that order (the theme deploys between publish and redirects). Each phase reads the
live store, prints its plan (a dry run also saves it to `out/golive_<phase>.txt`), and with `--apply`
saves a snapshot of the before-values of everything it changes, then runs its mutations in order,
stopping at the first error. A rerun after success plans nothing. A phase with blockers refuses to
apply. Every phase refuses to run unless README.md "## Owner approvals" has dated
`Prices approved:` and `Dev theme approved:` lines.

- prices: store prices from `diff.diff()`; NZ Trade fixed prices for every NZ-active variant, then
  the NZ Trade adjustment to 0%; AU Trade fixed AUD prices for every AU-active variant, and AU quantity
  rules on each Single variant (minimum = increment = the sheet's pack qty: AU trade buys full outers
  only). Singles whose store outers differ from the sheet's pack qty are planned and listed as a warning.
- stock: carries the stock of the retiring listings (`colorfill-tube-*`, `colorfill-box`,
  `magic-eraser`) at Maungaturoto Warehouse to their same-SKU twins on the new DRAFT products. A twin
  that is a bundle passes the stock to its component, times the component quantity.
- publish: spec-ACTIVE products go ACTIVE, published to the Online Store and the market catalog
  publications matching their markets. `--zero-stock hold` keeps new products with no stock DRAFT.
  Never changes the AU market's status.
- redirects: creates `out/redirects.csv`'s redirects, only once every target is live.
- retire: zeroes the stock the stock phase carried off the retiring listings (read from the latest stock
  snapshot; a source whose stock moved since is warned about, with its target, and still zeroed), then sets
  the listings DRAFT, only once each has its redirect on the store and a live target.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Callable, Iterator, Sequence

from tools.catalogue.apply_markets import Ref, Step, apply as apply_steps
from tools.catalogue.apply_products import NZ_LOCATION
from tools.catalogue.apply_redirects import OUT as REDIRECTS_CSV, URL_REDIRECT_CREATE, RedirectError, to_create
from tools.catalogue.diff import AU_TRADE_CATALOG, NZ_TRADE_CATALOG, diff, pick_current, sku_index
from tools.catalogue.model import ProductSpec, money
from tools.catalogue.shopify import SNAPSHOT_DIR, snapshot_name
from tools.catalogue.store import LiveProduct, LiveVariant, Redirect, StoreState

HERE = Path(__file__).parent
README = HERE / "README.md"
OUT = HERE / "out"
PRICE_REPORT = OUT / "price_report.csv"
PHASES = ("prices", "stock", "publish", "redirects", "retire")
APPROVALS = ("Prices approved", "Dev theme approved")
AU_MARKET_HANDLE = "au-trade"
FIXED_PRICES_PER_CALL = 250  # documented limit of priceListFixedPricesAdd
ROWS_PER_CALL = 100

Gql = Callable[..., dict]

# Every operation below was validated with the Shopify AI Toolkit validator (admin 2026-10),
# mutations also with literal inputs to check the input field names.
VARIANT_PRICES = """mutation VariantPrices($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id sku price } userErrors { field message code } } }"""

FIXED_PRICES_ADD = """mutation FixedPrices($priceListId: ID!, $prices: [PriceListPriceInput!]!) {
  priceListFixedPricesAdd(priceListId: $priceListId, prices: $prices) {
    prices { variant { id } price { amount currencyCode } } userErrors { field message code } } }"""

PRICE_LIST_UPDATE = """mutation Adjustment($id: ID!, $input: PriceListUpdateInput!) {
  priceListUpdate(id: $id, input: $input) {
    priceList { id parent { adjustment { type value } } } userErrors { field message code } } }"""

QUANTITY_RULES_ADD = """mutation Rules($priceListId: ID!, $quantityRules: [QuantityRuleInput!]!) {
  quantityRulesAdd(priceListId: $priceListId, quantityRules: $quantityRules) {
    quantityRules { minimum maximum increment productVariant { id } } userErrors { field message code } } }"""

# As of 2026-07 inventorySetQuantities requires an idempotency key (`@idempotent`); see stock_step().
SET_STOCK = """mutation SetStock($input: InventorySetQuantitiesInput!, $key: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $key) {
    inventoryAdjustmentGroup { reason changes { name delta quantityAfterChange item { id } location { id } } }
    userErrors { field message code } } }"""

PUBLICATION_CREATE = """mutation PubCreate($input: PublicationCreateInput!) {
  publicationCreate(input: $input) { publication { id autoPublish catalog { title } }
    userErrors { field message code } } }"""

PUBLISH = """mutation Publish($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) { userErrors { field message } } }"""

PRODUCT_STATUS = """mutation Status($product: ProductUpdateInput!) {
  productUpdate(product: $product) { product { id handle status } userErrors { field message } } }"""

INVENTORY_QUERY = """query Inventory($after: String, $location: ID!) { productVariants(first: 50, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { id sku inventoryQuantity requiresComponents product { id handle status }
    productVariantComponents(first: 5) { pageInfo { hasNextPage } nodes { quantity productVariant { id sku } } }
    inventoryItem { id inventoryLevel(locationId: $location) { quantities(names: ["available"]) { name quantity } } } } } }"""

RULES_QUERY = """query Rules($id: ID!, $after: String) { priceList(id: $id) {
  quantityRules(first: 100, after: $after, originType: FIXED) { pageInfo { hasNextPage endCursor }
    nodes { minimum maximum increment productVariant { id } } } } }"""

PUBLICATIONS_QUERY = """query Publications { catalogs(first: 10, type: MARKET) { nodes { id title publication { id } } }
  publications(first: 20, catalogType: APP) { nodes { id catalog { ... on AppCatalog { apps(first: 5) { nodes { handle } } } } } } }"""

INCLUDED_QUERY = """query Included($id: ID!, $after: String) { publication(id: $id) {
  includedProducts(first: 250, after: $after) { pageInfo { hasNextPage endCursor } nodes { id } } } }"""

COLLECTION_QUERY = """query Collection($handle: String!) {
  collectionByIdentifier(identifier: { handle: $handle }) { id handle } }"""

MARKET_STATUS_QUERY = """query MarketStatus { markets(first: 20) { nodes { handle status } } }"""


class GoLiveError(Exception):
    pass


# --- approvals --------------------------------------------------------------------------

def check_approvals(readme: str) -> None:
    m = re.search(r"^## Owner approvals\s*$(.*?)(?=^## |\Z)", readme, re.M | re.S)
    if not m:
        raise GoLiveError('README has no "## Owner approvals" section')
    missing = [label for label in APPROVALS
               if not re.search(rf"^- {label}:\s*\d{{4}}-\d{{2}}-\d{{2}}\s*$", m.group(1), re.M)]
    if missing:
        raise GoLiveError("README owner approvals missing a dated line: " + ", ".join(missing))


# --- live state -------------------------------------------------------------------------

@dataclass(frozen=True)
class VariantStock:
    variant_id: str
    sku: str
    product_id: str
    handle: str
    product_status: str
    inventory_item_id: str
    available: int | None  # at Maungaturoto Warehouse; None when not stocked there
    total: int  # inventoryQuantity: sellable across all locations
    requires_components: bool
    components: tuple[tuple[str, str, int], ...] = ()  # (variant id, sku, quantity)


@dataclass
class Live:
    store: StoreState
    stock: list[VariantStock] = field(default_factory=list)
    au_rules: dict[str, tuple[int, int | None, int]] = field(default_factory=dict)  # variant id -> min, max, inc
    online_store: str | None = None  # publication id
    catalog_publications: dict[str, str | None] = field(default_factory=dict)  # catalog title -> publication id
    included: dict[str, set[str]] = field(default_factory=dict)  # publication id -> product ids
    collections: set[str] = field(default_factory=set)  # collection handles that exist
    redirects_csv: list[Redirect] = field(default_factory=list)
    stock_snapshot: dict | None = None  # the latest stock-phase completion record, if any

    def location_id(self) -> str:
        for loc in self.store.locations:
            if loc.name == NZ_LOCATION:
                return loc.id
        raise GoLiveError(f"location {NZ_LOCATION!r} not on the store")


def _nested_pages(gql: Gql, query: str, path: Sequence[str], variables: dict) -> Iterator[dict]:
    after = None
    while True:
        conn = gql(query, {**variables, "after": after})
        for key in path:
            conn = conn[key]
        yield from conn["nodes"]
        if not conn["pageInfo"]["hasNextPage"]:
            return
        after = conn["pageInfo"]["endCursor"]


def _variant_stock(n: dict) -> VariantStock:
    comps = n["productVariantComponents"]
    if comps["pageInfo"]["hasNextPage"]:
        raise GoLiveError(f"{n['sku']}: more than 5 bundle components")
    level = n["inventoryItem"]["inventoryLevel"]
    available = None if level is None else next(
        (q["quantity"] for q in level["quantities"] if q["name"] == "available"), 0)
    return VariantStock(
        variant_id=n["id"], sku=n["sku"] or "", product_id=n["product"]["id"], handle=n["product"]["handle"],
        product_status=n["product"]["status"], inventory_item_id=n["inventoryItem"]["id"], available=available,
        total=n["inventoryQuantity"] or 0, requires_components=n["requiresComponents"],
        components=tuple((c["productVariant"]["id"], c["productVariant"]["sku"] or "", c["quantity"])
                         for c in comps["nodes"]))


def read_redirects_csv(path: Path = REDIRECTS_CSV) -> list[Redirect]:
    if not path.exists():
        return []
    with path.open(newline="") as f:
        return [Redirect(r["path"], r["target"]) for r in csv.DictReader(f)]


STOCK_DONE = "apply_golive_stock_done"  # completion record, written only after every stock mutation succeeded


def latest_stock_snapshot(snapshot_dir: Path = SNAPSHOT_DIR) -> dict | None:
    """The newest stock-phase completion record (names sort by UTC timestamp), or None. The before-snapshot
    (`*-apply_golive_stock.json`) is never read here: it is written before the mutations and so also exists
    for a run that failed."""
    found = sorted(snapshot_dir.glob(f"*-{STOCK_DONE}.json"))
    return json.loads(found[-1].read_text()) if found else None


def fetch_live(gql: Gql, *, redirects_csv: Path = REDIRECTS_CSV) -> Live:
    from tools.catalogue.store import fetch_store

    live = Live(store=fetch_store(gql), redirects_csv=read_redirects_csv(redirects_csv),
                stock_snapshot=latest_stock_snapshot())
    live.stock = [_variant_stock(n) for n in _nested_pages(
        gql, INVENTORY_QUERY, ("productVariants",), {"location": live.location_id()})]
    au = live.store.catalog(AU_TRADE_CATALOG)
    if au is not None and au.price_list is not None:
        live.au_rules = {n["productVariant"]["id"]: (n["minimum"], n["maximum"], n["increment"])
                         for n in _nested_pages(gql, RULES_QUERY, ("priceList", "quantityRules"),
                                                {"id": au.price_list.id})}
    pubs = gql(PUBLICATIONS_QUERY)
    live.catalog_publications = {c["title"]: (c["publication"] or {}).get("id") for c in pubs["catalogs"]["nodes"]}
    live.online_store = next((p["id"] for p in pubs["publications"]["nodes"]
                              if any(a["handle"] == "online_store"
                                     for a in ((p.get("catalog") or {}).get("apps") or {}).get("nodes", []))),
                             None)
    for pub in [live.online_store, *live.catalog_publications.values()]:
        if pub:
            live.included[pub] = {n["id"] for n in _nested_pages(
                gql, INCLUDED_QUERY, ("publication", "includedProducts"), {"id": pub})}
    for handle in sorted({t.split("/", 2)[2] for t in (r.target for r in live.redirects_csv)
                          if t.startswith("/collections/")}):
        if gql(COLLECTION_QUERY, {"handle": handle})["collectionByIdentifier"]:
            live.collections.add(handle)
    return live


# --- plans ------------------------------------------------------------------------------

@dataclass
class PhasePlan:
    phase: str
    steps: list[Step] = field(default_factory=list)
    lines: list[str] = field(default_factory=list)  # what the dry run prints
    before: dict = field(default_factory=dict)  # snapshot payload: before-values of what changes
    blockers: list[str] = field(default_factory=list)  # any blocker refuses --apply
    warnings: list[str] = field(default_factory=list)
    completion: dict | None = None  # written as `<phase>_done` only after every step succeeded


def retiring(handle: str) -> bool:
    return handle.startswith("colorfill-tube-") or handle in ("colorfill-box", "magic-eraser")


def stock_step(describe: str, phase: str, quantities: list[dict]) -> Step:
    """An inventorySetQuantities step whose idempotency key is a hash of the phase and the batch's content:
    retrying the same batch reuses the key (Shopify applies it once); a different batch gets another key."""
    content = json.dumps({"phase": phase, "quantities": sorted(
        (q["inventoryItemId"], q["locationId"], q["quantity"], q["changeFromQuantity"]) for q in quantities)},
        sort_keys=True)
    key = f"unika-golive-{phase}-" + hashlib.sha256(content.encode()).hexdigest()[:40]
    return Step(describe, "inventorySetQuantities", SET_STOCK,
                {"input": {"name": "available", "reason": "correction", "quantities": quantities}, "key": key})


def _chunks(items: list, n: int) -> Iterator[list]:
    for i in range(0, len(items), n):
        yield items[i:i + n]


def _price_list(store: StoreState, title: str):
    cat = store.catalog(title)
    if cat is None or cat.price_list is None:
        raise GoLiveError(f"catalog {title!r} or its price list is not on the store")
    return cat.price_list


def _pct(old: Decimal, new: Decimal) -> Decimal:
    return (new - old) / old * 100 if old else Decimal("Infinity")


def plan_prices(catalogue: Sequence[ProductSpec], live: Live) -> PhasePlan:
    store = live.store
    plan = PhasePlan("prices")
    index = sku_index(store)
    handle_of = {v.sku: spec.handle for spec in catalogue for v in spec.variants}

    def variant(sku: str) -> tuple[LiveProduct, LiveVariant] | None:
        """The variant the diff priced; None (and a blocker) when it is not on the spec's own product,
        i.e. pick_current fell back to a same-SKU variant on another product."""
        found = pick_current(index, sku, handle_of[sku])
        if found is None:
            raise GoLiveError(f"{sku} ({handle_of[sku]}) is not on the store: run apply_products first")
        if found[0].handle != handle_of[sku]:
            blocker = (f"{sku}: the spec puts it on {handle_of[sku]}, but the store variant found is on "
                       f"{found[0].handle}: not pricing it")
            if blocker not in plan.blockers:
                plan.blockers.append(blocker)
            return None
        return found

    changes = diff(catalogue, store).price_changes
    by_field = {f: [pc for pc in changes if pc.field == f] for f in ("store", "nz-trade", "au-trade")}

    # Trade prices are written first (1. NZ Trade fixed prices, 2. its adjustment to 0%, 3. AU Trade fixed
    # prices, 4. AU quantity rules) and 5. store prices last, so a trade buyer never sees a new retail
    # price without their fixed price.
    def fixed(fld: str, title: str) -> None:
        pl = _price_list(store, title)
        prices, before = [], {}
        for pc in by_field[fld]:
            if (found := variant(pc.sku)) is None:
                continue
            v = found[1]
            prices.append({"variantId": v.id, "price": {"amount": str(pc.new), "currencyCode": pl.currency}})
            before[v.id] = None if pc.old is None else str(pc.old)
        plan.before[f"{fld}_fixed_prices"] = before
        for i, chunk in enumerate(_chunks(prices, FIXED_PRICES_PER_CALL), 1):
            plan.steps.append(Step(f"{title}: {len(chunk)} fixed {pl.currency} price(s), batch {i}",
                                   "priceListFixedPricesAdd", FIXED_PRICES_ADD,
                                   {"priceListId": pl.id, "prices": chunk}))
        plan.lines.append(f"{title} fixed prices to set: {len(prices)} "
                          f"({sum(pc.old is None for pc in by_field[fld])} new, now {pl.fixed_prices_count} on the list)")

    fixed("nz-trade", NZ_TRADE_CATALOG)
    nz = _price_list(store, NZ_TRADE_CATALOG)
    plan.before["nz_trade_adjustment"] = {"type": nz.adjustment_type,
                                          "value": None if nz.adjustment_value is None else str(nz.adjustment_value)}
    if nz.adjustment_type != "PERCENTAGE_DECREASE" or nz.adjustment_value != 0:
        plan.steps.append(Step(f"{NZ_TRADE_CATALOG}: adjustment {nz.adjustment_type} {nz.adjustment_value} -> 0%",
                               "priceListUpdate", PRICE_LIST_UPDATE,
                               {"id": nz.id, "input": {"parent": {"adjustment": {
                                   "type": "PERCENTAGE_DECREASE", "value": 0}}}}))
        plan.lines.append(f"{NZ_TRADE_CATALOG} adjustment: {nz.adjustment_type} {nz.adjustment_value} -> 0%")
    else:
        plan.lines.append(f"{NZ_TRADE_CATALOG} adjustment: already 0%")
    fixed("au-trade", AU_TRADE_CATALOG)

    # 4. AU quantity rules: each Single of an AU-active product sells in whole outers
    au = _price_list(store, AU_TRADE_CATALOG)
    pack_of: dict[str, int] = {}
    no_au_price, outer_mismatch = [], []
    for spec in catalogue:
        if "au-trade" not in spec.markets:
            continue
        priced = {v.sku for v in spec.variants if v.au_trade is not None}
        sheet_packs = [x.strip() for x in spec.metafields.get("pack_qty", "").split(",") if x.strip()]
        outers: dict[str, list[int]] = {}
        for v in spec.variants:
            if v.multipack_of:
                outers.setdefault(v.multipack_of, []).append(v.units)
        for single, units in outers.items():
            # The rule is the sheet's pack qty (the IPS outer). A product made of several parts (ColorFill)
            # lists one pack qty per part; its Single is matched to its part by its one outer.
            if len(sheet_packs) == 1:
                pack = sheet_packs[0]
            elif len(units) == 1 and str(units[0]) in sheet_packs:
                pack = str(units[0])
            else:
                pack = None
            if pack is None or not pack.isdigit() or int(pack) <= 1:
                plan.blockers.append(
                    f"AU quantity rule for {single} ({spec.handle}): no usable sheet pack qty "
                    f"({', '.join(sheet_packs) or 'missing'}; store outers {', '.join(map(str, units))})")
                continue
            pack_of[single] = int(pack)
            if units != [int(pack)]:
                outer_mismatch.append(f"{spec.handle} {single}: store outers {', '.join(map(str, units))}; "
                                      f"sheet pack qty {pack}")
            if single not in priced:
                no_au_price.append(single)
    rules, plan.before["au_quantity_rules"] = [], {}
    for sku, pack in pack_of.items():
        if (found := variant(sku)) is None:
            continue
        v = found[1]
        if live.au_rules.get(v.id) != (pack, None, pack):
            rules.append({"variantId": v.id, "minimum": pack, "increment": pack})
            plan.before["au_quantity_rules"][v.id] = live.au_rules.get(v.id)
    for i, chunk in enumerate(_chunks(rules, ROWS_PER_CALL), 1):
        plan.steps.append(Step(f"{AU_TRADE_CATALOG}: {len(chunk)} quantity rule(s), batch {i}",
                               "quantityRulesAdd", QUANTITY_RULES_ADD,
                               {"priceListId": au.id, "quantityRules": chunk}))
    plan.lines.append(f"{AU_TRADE_CATALOG} quantity rules to set (Single: minimum = increment = sheet pack qty): "
                      f"{len(rules)} of {len(pack_of)}")
    if outer_mismatch:
        plan.warnings.append("store outers differ from sheet pack qty — check before AU is switched on "
                             f"({len(outer_mismatch)} Single(s); rule set to the sheet pack qty):\n    "
                             + "\n    ".join(outer_mismatch))
    if no_au_price:
        plan.warnings.append(f"{len(no_au_price)} AU Single variant(s) with a quantity rule but no AU fixed price "
                             f"(priced by the 0% adjustment): {', '.join(sorted(no_au_price))}")

    # 5. store prices, one bulk update per product, last
    per_product: dict[str, list[dict]] = {}
    plan.before["store_prices"] = {}
    rows = []
    for pc in by_field["store"]:
        if (found := variant(pc.sku)) is None:
            continue
        p, v = found
        per_product.setdefault(p.id, []).append({"id": v.id, "price": str(pc.new)})
        plan.before["store_prices"][v.id] = {"sku": pc.sku, "handle": p.handle, "price": str(v.price)}
        rows.append((pc, p.handle))
    handles = {p.id: p.handle for p in store.products}
    for product_id, variants in per_product.items():
        plan.steps.append(Step(f"store prices: {handles[product_id]} ({len(variants)} variant(s))",
                               "productVariantsBulkUpdate", VARIANT_PRICES,
                               {"productId": product_id, "variants": variants}))
    rows.sort(key=lambda r: _pct(r[0].old, r[0].new), reverse=True)
    plan.lines[:0] = [f"store prices to change: {len(rows)} (written after the trade prices)",
                      "  five largest by percent:"] + [
        f"    {pc.sku} ({h}): NZ${pc.old} -> NZ${pc.new} ({_pct(pc.old, pc.new):+.1f}%)" for pc, h in rows[:5]]
    return plan


def _money_text(text: str) -> Decimal | None:
    digits = re.sub(r"[^0-9.\-]", "", text or "")
    return Decimal(digits) if digits else None


def reconcile_report(rows: Sequence[dict], catalogue: Sequence[ProductSpec], store: StoreState) -> list[str]:
    """Check the approved price report's existing-variant rows against the plan: each row's new price
    is either planned here (from the report's current price) or already on the variant the diff prices
    (the new ColorFill colour products were created at the new price)."""
    planned = {pc.sku: pc for pc in diff(catalogue, store).price_changes if pc.field == "store"}
    index = sku_index(store)
    handle_of = {v.sku: spec.handle for spec in catalogue for v in spec.variants}
    n_planned, n_already, bad = 0, 0, []
    rows = [r for r in rows if r["kind"] == "existing variant"]
    for r in rows:
        current, new = _money_text(r["current_store"]), _money_text(r["new_store"])
        pc = planned.get(r["sku"])
        found = pick_current(index, r["sku"], handle_of.get(r["sku"], ""))
        if pc is not None and pc.new == new and pc.old == current:
            n_planned += 1
        elif pc is None and found is not None and money(found[1].price) == new:
            n_already += 1
        else:
            live = "not on store" if found is None else f"live NZ${found[1].price} on {found[0].handle}"
            plan = "no change planned" if pc is None else f"planned NZ${pc.old} -> NZ${pc.new}"
            bad.append(f"  MISMATCH {r['sku']}: report NZ${current} -> NZ${new}; {live}; {plan}")
    return [f"approved price report: {len(rows)} existing-variant rows: {n_planned} planned here, "
            f"{n_already} already at the new price (on the new product), {len(bad)} MISMATCH"] + bad


@dataclass(frozen=True)
class StockMove:
    source: VariantStock
    target: VariantStock
    factor: int  # component quantity when the twin is a bundle, else 1
    qty: int


def stock_moves(live: Live) -> tuple[list[StockMove], list[VariantStock], list[str]]:
    """(moves, sources with no twin, blockers)."""
    by_id = {v.variant_id: v for v in live.stock}
    twins: dict[str, list[VariantStock]] = {}
    for v in live.stock:
        if not retiring(v.handle):
            twins.setdefault(v.sku, []).append(v)
    moves, skipped, blockers = [], [], []
    by_target: dict[str, VariantStock] = {}
    # A retiring listing that is no longer ACTIVE has been retired: its stock was carried and zeroed.
    sources = (v for v in live.stock if retiring(v.handle) and v.product_status == "ACTIVE")
    for src in sorted(sources, key=lambda v: (v.handle, v.sku)):
        found = twins.get(src.sku, []) if src.sku else []
        if not found:
            skipped.append(src)
            continue
        if len(found) > 1:
            blockers.append(f"{src.sku} ({src.handle}): more than one twin: {', '.join(t.handle for t in found)}")
            continue
        twin = found[0]
        if twin.requires_components:
            if len(twin.components) != 1:
                blockers.append(f"{twin.sku} ({twin.handle}): bundle of {len(twin.components)} components")
                continue
            comp_id, _sku, factor = twin.components[0]
            target = by_id.get(comp_id)
            if target is None:
                blockers.append(f"{twin.sku} ({twin.handle}): component {comp_id} not found")
                continue
        else:
            target, factor = twin, 1
        if target.variant_id in by_target:
            blockers.append(f"{target.sku} ({target.handle}): two sources land on it: "
                            f"{by_target[target.variant_id].handle} {by_target[target.variant_id].sku} and "
                            f"{src.handle} {src.sku}")
            continue
        by_target[target.variant_id] = src
        moves.append(StockMove(src, target, factor, max(src.available or 0, 0) * factor))
    return moves, skipped, blockers


def plan_stock(live: Live) -> PhasePlan:
    plan = PhasePlan("stock")
    location = live.location_id()
    moves, skipped, plan.blockers = stock_moves(live)
    quantities = []
    plan.before["available"] = {}
    # What was carried, for the retire phase (it zeroes these sources and checks they did not move since).
    plan.before["carried"] = [
        {"source_variant_id": m.source.variant_id, "source_inventory_item_id": m.source.inventory_item_id,
         "source_handle": m.source.handle, "source_sku": m.source.sku, "carried": max(m.source.available or 0, 0),
         "target_handle": m.target.handle, "target_sku": m.target.sku, "factor": m.factor, "target_qty": m.qty}
        for m in moves]
    for m in moves:
        t = m.target
        via = f" (twin {m.source.sku} is a bundle of {m.factor})" if m.factor != 1 else ""
        status = "unchanged" if t.available == m.qty else "SET"
        plan.lines.append(f"{m.source.handle} {m.source.sku} available {m.source.available} -> "
                          f"{t.handle} {t.sku}{via}: {t.available} -> {m.qty} [{status}]")
        if t.available == m.qty:
            continue
        if t.available is None:
            plan.blockers.append(f"{t.sku} ({t.handle}) is not stocked at {NZ_LOCATION}")
            continue
        if t.product_status == "ACTIVE":
            plan.blockers.append(f"refusing to overwrite stock of {t.sku} on {t.handle}: the product is ACTIVE")
            continue
        quantities.append({"inventoryItemId": t.inventory_item_id, "locationId": location, "quantity": m.qty,
                           "changeFromQuantity": t.available})
        plan.before["available"][t.inventory_item_id] = {"sku": t.sku, "handle": t.handle, "available": t.available}
    for src in skipped:
        plan.lines.append(f"{src.handle} {src.sku} available {src.available}: no twin on a new product — skipped")
    retired = sorted({v.handle for v in live.stock if retiring(v.handle) and v.product_status != "ACTIVE"})
    if retired:
        plan.lines.append(f"retiring listings no longer ACTIVE (already retired, not sources): {len(retired)}")
    for i, chunk in enumerate(_chunks(quantities, ROWS_PER_CALL), 1):
        plan.steps.append(stock_step(f"set available at {NZ_LOCATION}: {len(chunk)} item(s), batch {i}",
                                     "stock", chunk))
    plan.completion = {"carried": plan.before["carried"]}
    plan.lines.append(f"sources: {len(moves) + len(skipped)} ({len(skipped)} with no twin, "
                      f"{sum(max(s.available or 0, 0) for s in skipped)} units left behind); "
                      f"source units carried: {sum(max(m.source.available or 0, 0) for m in moves)}; "
                      f"target units: {sum(m.qty for m in moves)}; targets to set: {len(quantities)}")
    return plan


def projected_stock(live: Live) -> dict[str, int]:
    """Sellable quantity per variant once the stock phase has run (DRAFT targets only)."""
    totals = {v.variant_id: v.total for v in live.stock}
    moves, _skipped, _blockers = stock_moves(live)
    for m in moves:
        if m.target.product_status != "ACTIVE" and m.target.available is not None:
            totals[m.target.variant_id] += m.qty - m.target.available
    return totals


def _au_status_line(store: StoreState) -> str:
    market = next((m for m in store.markets if m.handle == AU_MARKET_HANDLE), None)
    status = "missing" if market is None else market.status
    return f"AU Trade market ({AU_MARKET_HANDLE}) status: {status} — " + (
        "unchanged" if status == "DRAFT" else "WARNING: expected DRAFT")


def plan_publish(catalogue: Sequence[ProductSpec], live: Live, zero_stock: str | None, *,
                 create_au_publication: bool = False) -> PhasePlan:
    if zero_stock not in ("sold-out", "hold"):
        raise GoLiveError("publish needs --zero-stock sold-out|hold")
    plan = PhasePlan("publish")
    store = live.store
    if not live.online_store:
        raise GoLiveError("Online Store publication not found")
    nz_pub = live.catalog_publications.get(NZ_TRADE_CATALOG)
    if not nz_pub:
        raise GoLiveError(f"catalog {NZ_TRADE_CATALOG!r} has no publication")
    au_pub: str | Ref | None = live.catalog_publications.get(AU_TRADE_CATALOG)
    if au_pub is None:
        au_cat = store.catalog(AU_TRADE_CATALOG)
        if create_au_publication and au_cat is not None:
            plan.steps.append(Step(f"create an empty publication for {AU_TRADE_CATALOG!r} (no auto-publish)",
                                   "publicationCreate", PUBLICATION_CREATE,
                                   {"input": {"catalogId": au_cat.id, "defaultState": "EMPTY", "autoPublish": False}},
                                   result=("publicationCreate", "publication", "id"), yields="au-publication"))
            plan.before["au_publication"] = None  # none before: this run creates it
            au_pub = Ref("au-publication")
        else:
            plan.warnings.append(f"catalog {AU_TRADE_CATALOG!r} has no publication, so it shows every Online Store "
                                 "product; AU-active products are not published to it. Rerun with "
                                 "--create-au-publication to create an empty one and publish the AU-active set.")
    projected = projected_stock(live)
    by_product: dict[str, list[VariantStock]] = {}
    for v in live.stock:
        by_product.setdefault(v.product_id, []).append(v)

    def zero(product: LiveProduct) -> bool:
        variants = by_product.get(product.id, [])
        counted = [v for v in variants if not v.requires_components] or variants
        return all(projected.get(v.variant_id, 0) <= 0 for v in counted)

    live_by_handle = {p.handle: p for p in store.products}
    kept, activate, held, zeros = [], [], [], []
    for spec in catalogue:
        if spec.status != "ACTIVE":
            continue
        product = live_by_handle.get(spec.handle)
        if product is None:
            raise GoLiveError(f"{spec.handle} is not on the store: run apply_products first")
        if product.status == "ACTIVE":
            kept.append((spec, product))
            continue
        if product.media_count == 0:
            plan.blockers.append(f"{spec.handle} has no image: not setting it ACTIVE")
            continue
        if zero(product):
            zeros.append(spec.handle)
            if zero_stock == "hold":
                held.append(spec.handle)
                continue
        activate.append((spec, product))

    plan.before["products"] = {}
    for spec, product in kept + activate:
        wanted: list[str | Ref] = [live.online_store]
        if "nz-trade" in spec.markets:
            wanted.append(nz_pub)
        if "au-trade" in spec.markets and au_pub is not None:
            wanted.append(au_pub)
        missing = [p for p in wanted if isinstance(p, Ref) or product.id not in live.included.get(p, set())]
        plan.before["products"][product.id] = {
            "handle": product.handle, "status": product.status,
            "publications": sorted(p for p, ids in live.included.items() if product.id in ids)}
        if missing:
            names = ", ".join("AU Trade" if isinstance(p, Ref) or p == au_pub else
                              "Online Store" if p == live.online_store else "NZ Trade" for p in missing)
            plan.steps.append(Step(f"publish {product.handle} to {names}", "publishablePublish", PUBLISH,
                                   {"id": product.id, "input": [{"publicationId": p} for p in missing]}))
    for spec, product in activate:
        plan.steps.append(Step(f"set {product.handle} ACTIVE", "productUpdate", PRODUCT_STATUS,
                               {"product": {"id": product.id, "status": "ACTIVE"}}))

    new_total = len(activate) + len(held) + sum(1 for b in plan.blockers if "no image" in b)
    plan.lines.append(f"--zero-stock {zero_stock}: {len(activate)} product(s) to set ACTIVE; "
                      f"{len(kept)} already ACTIVE; {len(held)} held DRAFT")
    plan.lines.append(f"  of {new_total} spec-ACTIVE DRAFT product(s), {len(zeros)} have no stock after the carry-over: "
                      f"sold-out would publish {new_total - len(plan.blockers)}, hold would publish "
                      f"{new_total - len(plan.blockers) - len(zeros)}")
    if zeros:
        plan.lines.append("  no stock after the carry-over: " + ", ".join(zeros))
    for handle in held:
        plan.lines.append(f"  held DRAFT (no stock): {handle}")
    plan.lines.append(f"  publish steps: {sum(s.mutation == 'publishablePublish' for s in plan.steps)}")
    plan.lines.append(_au_status_line(store))
    return plan


def _target_problem(target: str, live: Live) -> str | None:
    kind, _, handle = target.lstrip("/").partition("/")
    if kind == "products":
        product = next((p for p in live.store.products if p.handle == handle), None)
        if product is None:
            return "product not on the store"
        return None if product.status == "ACTIVE" else f"product is {product.status}"
    if kind == "collections":
        return None if handle in live.collections else "collection does not exist"
    return "unsupported target"


def plan_retire(live: Live) -> PhasePlan:
    """Zero the stock the stock phase carried off the retiring listings (so it is not counted or sold
    twice), then set those listings DRAFT, once each has a live redirect."""
    plan = PhasePlan("retire")
    rows = {r.path: r.target for r in live.redirects_csv}
    on_store = {r.path: r.target for r in live.store.redirects}
    to_draft = [p for p in live.store.products if retiring(p.handle) and p.status == "ACTIVE"]
    plan.before["status"] = {p.id: {"handle": p.handle, "status": p.status} for p in to_draft}
    for p in to_draft:
        path = f"/products/{p.handle}"
        target = rows.get(path)
        if target is None:
            plan.blockers.append(f"{p.handle}: no row in redirects.csv")
        elif problem := _target_problem(target, live):
            plan.blockers.append(f"{p.handle}: redirect target {target}: {problem}")
        elif on_store.get(path) != target:
            plan.blockers.append(f"{p.handle}: redirect {path} -> {target} is not on the store: run redirects first")

    # zero the carried sources first, compare-and-swap on the current quantity
    zeroes, plan.before["available"] = [], {}
    if live.stock_snapshot is None:
        plan.blockers.append(f"no stock-phase completion record (snapshots/*-{STOCK_DONE}.json): the stock phase has "
                             "not finished successfully, so what was carried is unknown and nothing is zeroed")
        carried = []
    else:
        carried = live.stock_snapshot.get("carried", [])
    by_id = {v.variant_id: v for v in live.stock}
    for c in carried:
        src = by_id.get(c["source_variant_id"])
        if src is None:
            plan.blockers.append(f"{c['source_handle']} {c['source_sku']}: carried, but no longer on the store")
            continue
        current = src.available
        if current != c["carried"] and not (current == 0 and src.product_status != "ACTIVE"):
            plan.warnings.append(
                f"STOCK MOVED SINCE CARRY-OVER: {src.handle} {src.sku} carried {c['carried']}, now {current}; "
                f"target {c['target_handle']} {c['target_sku']} (factor {c['factor']}) may need correcting by hand")
        if not current:
            continue
        zeroes.append({"inventoryItemId": src.inventory_item_id, "locationId": live.location_id(), "quantity": 0,
                       "changeFromQuantity": current})
        plan.before["available"][src.inventory_item_id] = {"sku": src.sku, "handle": src.handle, "available": current}
    for i, chunk in enumerate(_chunks(zeroes, ROWS_PER_CALL), 1):
        plan.steps.append(stock_step(f"zero carried stock on retiring listings at {NZ_LOCATION}: {len(chunk)} "
                                     f"item(s), batch {i}", "retire", chunk))
    for p in to_draft:
        plan.steps.append(Step(f"set {p.handle} DRAFT", "productUpdate", PRODUCT_STATUS,
                               {"product": {"id": p.id, "status": "DRAFT"}}))
    plan.lines.append(f"carried sources to zero: {len(zeroes)} ({sum(z['changeFromQuantity'] for z in zeroes)} units); "
                      f"sources in the stock snapshot: {len(carried)}")
    plan.lines.append(f"products to set DRAFT: {len(to_draft)} "
                      f"({sum(p.handle.startswith('colorfill-tube-') for p in to_draft)} colorfill-tube-*, "
                      f"{sum(p.handle == 'colorfill-box' for p in to_draft)} colorfill-box, "
                      f"{sum(p.handle == 'magic-eraser' for p in to_draft)} magic-eraser)")
    return plan


def plan_redirects(live: Live) -> PhasePlan:
    plan = PhasePlan("redirects")
    for r in live.redirects_csv:
        if problem := _target_problem(r.target, live):
            plan.blockers.append(f"{r.path} -> {r.target}: {problem}")
    try:
        missing = to_create(live.redirects_csv, live.store.redirects)
    except RedirectError as e:
        plan.blockers.append(str(e))
        missing = []
    plan.before["redirects"] = [{"id": r.id, "path": r.path, "target": r.target} for r in live.store.redirects]
    plan.steps = [Step(f"redirect {r.path} -> {r.target}", "urlRedirectCreate", URL_REDIRECT_CREATE,
                       {"urlRedirect": {"path": r.path, "target": r.target}}) for r in missing]
    plan.lines.append(f"redirects in redirects.csv: {len(live.redirects_csv)}; to create: {len(missing)}")
    return plan


# --- running ----------------------------------------------------------------------------

def describe(plan: PhasePlan) -> list[str]:
    out = [f"== phase {plan.phase} =="] + plan.lines
    out += [f"WARNING: {w}" for w in plan.warnings]
    out += [f"BLOCKER: {b}" for b in plan.blockers]
    out.append(f"mutations planned: {len(plan.steps)}")
    out += [f"  {i}. {s.describe}" for i, s in enumerate(plan.steps, 1)]
    if not plan.steps:
        out.append("nothing to do")
    return out


def run(plan: PhasePlan, gql: Gql, snapshot: Callable[[str, object], object], *, apply: bool) -> None:
    """With apply: refuse on blockers, snapshot the before-values, then run the steps in order,
    stopping at the first error."""
    if not apply:
        return
    if plan.blockers:
        raise GoLiveError(f"phase {plan.phase} refused: " + "; ".join(plan.blockers))
    if not plan.steps:
        return
    path = snapshot(snapshot_name(f"apply_golive_{plan.phase}"), plan.before)
    print(f"snapshot: {path}")
    apply_steps(plan.steps, gql)
    if plan.completion is not None:
        print(f"completion record: {snapshot(snapshot_name(f'apply_golive_{plan.phase}_done'), plan.completion)}")


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--phase", required=True, choices=PHASES)
    ap.add_argument("--apply", action="store_true", help="write to the store (default: print the plan)")
    ap.add_argument("--zero-stock", choices=("sold-out", "hold"),
                    help="publish only: sold-out = every spec-ACTIVE product goes ACTIVE; "
                         "hold = new products with no stock stay DRAFT")
    ap.add_argument("--create-au-publication", action="store_true",
                    help="publish only: create an empty publication for the AU Trade catalog if it has none")
    ap.add_argument("pricelist", nargs="?", default=os.environ.get("UNIKA_PRICELIST"))
    args = ap.parse_args(argv)
    check_approvals(README.read_text())
    if args.phase == "publish" and not args.zero_stock:
        ap.error("--phase publish needs --zero-stock sold-out|hold")
    if args.phase in ("prices", "publish") and not args.pricelist:
        ap.error("give the price list path or set UNIKA_PRICELIST")

    from tools.catalogue.shopify import gql, snapshot

    live = fetch_live(gql)
    catalogue = None
    if args.phase in ("prices", "publish"):
        from tools.catalogue.images import has_image
        from tools.catalogue.model import build_catalogue
        from tools.catalogue.pricelist import load_pricelist
        from tools.catalogue.store import fetch_laminate_matches
        catalogue = build_catalogue(load_pricelist(Path(args.pricelist)), has_image, fetch_laminate_matches(gql))

    if args.phase == "prices":
        plan = plan_prices(catalogue, live)
        if PRICE_REPORT.exists():
            with PRICE_REPORT.open(newline="", encoding="utf-8") as f:
                plan.lines += reconcile_report(list(csv.DictReader(f)), catalogue, live.store)
    elif args.phase == "stock":
        plan = plan_stock(live)
    elif args.phase == "publish":
        plan = plan_publish(catalogue, live, args.zero_stock, create_au_publication=args.create_au_publication)
    elif args.phase == "retire":
        plan = plan_retire(live)
    else:
        plan = plan_redirects(live)

    lines = describe(plan)
    print("\n".join(lines))
    if not args.apply:
        path = OUT / f"golive_{plan.phase}.txt"
        path.write_text("\n".join(lines) + "\n")
        print(f"dry run saved: {path}")
        return 1 if plan.blockers else 0
    try:
        run(plan, gql, snapshot, apply=True)
    except GoLiveError as e:
        print(f"REFUSED: {e}", file=sys.stderr)
        return 1
    if args.phase == "publish":
        au = next((m for m in gql(MARKET_STATUS_QUERY)["markets"]["nodes"] if m["handle"] == AU_MARKET_HANDLE), None)
        print(f"AU Trade market ({AU_MARKET_HANDLE}) status after publish: {au and au['status']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
