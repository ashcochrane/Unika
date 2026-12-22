"""Create the redesign's product-line collections and navigation menus (strictly additive).

Target state (spec "Collections", plan Task 2):
- Smart collections, published to the Online Store, one per product line: `topseal`, `mitrebond`,
  `bolts-and-rods`, `jigs`, `cleaners`. `colorfill` already exists and is only linked to.
- Menus `header-products`, `header-tools`, `footer-shop`, `footer-trade`, `footer-help`.

This tool only creates. A collection or menu whose handle already exists is left exactly as it is,
whatever its rules or items, and menus link to it. A page a menu item needs but the store lacks is
left out of the menu and reported. The live theme's menus are never named in a mutation.

`python -m tools.catalogue.apply_storefront` prints the plan; `--apply` snapshots the current
collections/menus/pages, runs the creates in order (stopping at the first error), then reads back.
"""
from __future__ import annotations

import argparse
import json
from dataclasses import asdict, dataclass, field
from typing import Callable, Sequence

from tools.catalogue.shopify import ShopifyError, snapshot_name

ONLINE_STORE_PUBLICATION = "gid://shopify/Publication/92323872865"
COLORFILL_HANDLE = "colorfill"
# The live theme reads these; no step may name them (checked in plan()).
LIVE_THEME_MENUS = frozenset({"main-menu", "footer", "resources-menu", "about-menu"})


@dataclass(frozen=True)
class ProductLine:
    handle: str
    title: str
    product_types: tuple[str, ...]  # TYPE EQUALS any of these


PRODUCT_LINES = (
    ProductLine("topseal", "TopSeal", ("TopSeal",)),
    ProductLine("mitrebond", "MitreBond", ("MitreBond",)),
    ProductLine("bolts-and-rods", "Bolts and rods", ("Bolts", "Worktop Rods")),
    ProductLine("jigs", "Jigs", ("Jigs",)),
    ProductLine("cleaners", "Cleaners", ("Cleaner",)),
)


@dataclass(frozen=True)
class Link:
    title: str
    kind: str  # "collection", "page" or "url"
    target: str  # collection handle, page handle, or URL


LINE_LINKS = (Link("ColorFill", "collection", COLORFILL_HANDLE),
              *(Link(p.title, "collection", p.handle) for p in PRODUCT_LINES))
COLOUR_MATCHER = Link("Colour matcher", "page", "colour-matcher")
ORDER_PAD = Link("Quick order pad", "page", "order-pad")
TECH_DOCS = Link("Technical documents", "page", "technical-documents")


@dataclass(frozen=True)
class Menu:
    handle: str
    title: str
    links: tuple[Link, ...]


MENUS = (
    Menu("header-products", "Products", LINE_LINKS),
    Menu("header-tools", "Tools", (COLOUR_MATCHER, ORDER_PAD, TECH_DOCS)),
    Menu("footer-shop", "Shop", LINE_LINKS),
    Menu("footer-trade", "Trade", (Link("Apply for an account", "page", "trade-application"), ORDER_PAD,
                                   Link("Your orders and invoices", "url", "/account"))),
    Menu("footer-help", "Help", (COLOUR_MATCHER, TECH_DOCS, Link("Shipping", "page", "shipping"),
                                 Link("Returns", "page", "returns"))),
)

# Every operation below was validated with the Shopify AI Toolkit validator (admin 2026-10).
# None of these mutations takes or requires an @idempotent key (checked in the 2026-07 docs).
COLLECTION_CREATE = """mutation CollectionCreate($collection: CollectionCreateInput!) {
  collectionCreate(collection: $collection) { collection { id handle title productsCount { count } }
    userErrors { field message } } }"""

COLLECTION_PUBLISH = """mutation CollectionPublish($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) { publishable { ... on Collection { id handle } }
    userErrors { field message } } }"""

MENU_CREATE = """mutation MenuCreate($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) {
  menuCreate(title: $title, handle: $handle, items: $items) { menu { id handle title
    items { title type url resourceId } } userErrors { field message code } } }"""

STATE_QUERY = """query StorefrontState($after: String) {
  collections(first: 250) { pageInfo { hasNextPage } nodes { id handle } }
  menus(first: 250) { pageInfo { hasNextPage } nodes { id handle } }
  pages(first: 250) { pageInfo { hasNextPage } nodes { id handle } }
  products(first: 250, after: $after) { pageInfo { hasNextPage endCursor } nodes { productType } } }"""

VERIFY_COLLECTION = """query VerifyCollection($handle: String!, $publication: ID!) {
  collectionByIdentifier(identifier: { handle: $handle }) { handle title productsCount { count }
    publishedOnPublication(publicationId: $publication)
    sources { __typename ... on CollectionConditionsSource { inclusion { matchType
      conditions { __typename ... on CollectionSourceInclusionConditionProductType { relation values matchType } } } } }
    products(first: 100) { nodes { status } } } }"""

VERIFY_MENUS = """query VerifyMenus { menus(first: 50) { nodes { handle title items { title type url } } } }"""


class StorefrontError(Exception):
    pass


@dataclass
class StorefrontState:
    collections: dict[str, str]  # handle -> id
    menus: dict[str, str]
    pages: dict[str, str]
    product_types: frozenset[str] = field(default_factory=frozenset)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["product_types"] = sorted(self.product_types)
        return d


@dataclass(frozen=True)
class Ref:
    """An id returned by an earlier step, filled in at apply time."""
    name: str


@dataclass
class Step:
    describe: str
    mutation: str  # root field, e.g. "menuCreate"
    query: str
    variables: dict
    result: tuple[str, ...] = ()  # path from the mutation payload to the id this step yields
    yields: str | None = None  # Ref name the id is stored under


def _collection_create(line: ProductLine) -> Step:
    conditions = [{"productType": {"relation": "EQUALS", "matchType": "ANY", "values": [t]}}
                  for t in line.product_types]
    rule = " or ".join(f"TYPE EQUALS {t!r}" for t in line.product_types)
    return Step(
        f"create smart collection {line.handle} ({rule})", "collectionCreate", COLLECTION_CREATE,
        {"collection": {"title": line.title, "handle": line.handle, "sources": [{"source": {
            "title": line.title, "inclusion": {"matchType": "ANY", "conditions": conditions}}}]}},
        result=("collectionCreate", "collection", "id"), yields=f"collection:{line.handle}")


def _menu_item(link: Link, collection_ids: dict, pages: dict) -> dict | None:
    if link.kind == "collection":
        return {"title": link.title, "type": "COLLECTION", "resourceId": collection_ids[link.target]}
    if link.kind == "page":
        if link.target not in pages:
            return None
        return {"title": link.title, "type": "PAGE", "resourceId": pages[link.target]}
    return {"title": link.title, "type": "HTTP", "url": link.target}


def missing_pages(state: StorefrontState) -> list[str]:
    """Pages a wanted menu item links to that the store does not have (those items are left out)."""
    return [f"{link.target} ({menu.handle}: {link.title})" for menu in MENUS if menu.handle not in state.menus
            for link in menu.links if link.kind == "page" and link.target not in state.pages]


def plan(state: StorefrontState) -> list[Step]:
    if COLORFILL_HANDLE not in state.collections:
        raise StorefrontError(f"collection {COLORFILL_HANDLE!r} not found; menus link to it")
    unknown = [t for line in PRODUCT_LINES for t in line.product_types if t not in state.product_types]
    if unknown:
        raise StorefrontError(f"no product has type {', '.join(map(repr, unknown))}")

    steps: list[Step] = []
    collection_ids: dict[str, str | Ref] = dict(state.collections)
    for line in PRODUCT_LINES:
        if line.handle in state.collections:
            continue
        create = _collection_create(line)
        collection_ids[line.handle] = Ref(create.yields)
        steps += [create, Step(
            f"publish {line.handle} to the Online Store", "publishablePublish", COLLECTION_PUBLISH,
            {"id": Ref(create.yields), "input": [{"publicationId": ONLINE_STORE_PUBLICATION}]})]

    for menu in MENUS:
        if menu.handle in state.menus:
            continue
        items = [i for i in (_menu_item(link, collection_ids, state.pages) for link in menu.links) if i]
        steps.append(Step(f"create menu {menu.handle} ({', '.join(i['title'] for i in items)})",
                          "menuCreate", MENU_CREATE,
                          {"title": menu.title, "handle": menu.handle, "items": items}))

    for s in steps:
        if s.mutation == "menuCreate" and s.variables["handle"] in LIVE_THEME_MENUS:
            raise StorefrontError(f"refusing to touch live-theme menu {s.variables['handle']!r}")
    return steps


def _resolve(value, ids: dict[str, str]):
    if isinstance(value, Ref):
        return ids[value.name]
    if isinstance(value, dict):
        return {k: _resolve(v, ids) for k, v in value.items()}
    if isinstance(value, list):
        return [_resolve(v, ids) for v in value]
    return value


def _show(value):
    if isinstance(value, Ref):
        return f"<id from {value.name}>"
    if isinstance(value, dict):
        return {k: _show(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_show(v) for v in value]
    return value


def describe(steps: Sequence[Step]) -> list[str]:
    if not steps:
        return ["nothing to do: the product-line collections and menus all exist"]
    return [f"{i}. {s.describe}\n   {s.mutation} {json.dumps(_show(s.variables), sort_keys=True)}"
            for i, s in enumerate(steps, 1)]


def apply(steps: Sequence[Step], state: StorefrontState, gql: Callable[..., dict],
          snapshot: Callable[[str, dict], object]) -> dict[str, str]:
    """Snapshot `state`, then run the steps in order; the first error stops the run."""
    if not steps:
        return {}
    print(f"snapshot: {snapshot(snapshot_name('apply_storefront'), state.to_dict())}")
    ids: dict[str, str] = {}
    done: list[str] = []
    for s in steps:
        try:
            data = gql(s.query, _resolve(s.variables, ids), mutation=True)
        except ShopifyError as e:
            finished = "".join(f"\n  done: {d}" for d in done) or "\n  nothing was done"
            raise StorefrontError(f"stopped at: {s.describe}: Shopify said: {e}{finished}") from e
        if s.yields:
            node = data
            for key in s.result:
                node = node[key]
            ids[s.yields] = node
        done.append(s.describe)
        print(f"done: {s.describe}")
    return ids


def _one_page(data: dict, key: str) -> list[dict]:
    if data[key]["pageInfo"]["hasNextPage"]:
        raise StorefrontError(f"more than 250 {key}; this tool reads one page")
    return data[key]["nodes"]


def fetch_state(gql: Callable[..., dict]) -> StorefrontState:
    data = gql(STATE_QUERY, {"after": None})
    types = {p["productType"] for p in data["products"]["nodes"]}
    page = data["products"]["pageInfo"]
    while page["hasNextPage"]:
        more = gql(STATE_QUERY, {"after": page["endCursor"]})
        types |= {p["productType"] for p in more["products"]["nodes"]}
        page = more["products"]["pageInfo"]
    return StorefrontState(
        collections={c["handle"]: c["id"] for c in _one_page(data, "collections")},
        menus={m["handle"]: m["id"] for m in _one_page(data, "menus")},
        pages={p["handle"]: p["id"] for p in _one_page(data, "pages")},
        product_types=frozenset(types))


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="run the mutations (default: print the plan)")
    args = ap.parse_args(argv)

    from tools.catalogue.shopify import gql, snapshot

    state = fetch_state(gql)
    wanted = [p.handle for p in PRODUCT_LINES] + [m.handle for m in MENUS]
    for handle in wanted:
        if handle in state.collections or handle in state.menus:
            print(f"exists, left alone: {handle}")
    for missing in missing_pages(state):
        print(f"missing page, item left out: {missing}")
    steps = plan(state)
    for line in describe(steps):
        print(line)
    if not args.apply or not steps:
        return 0
    apply(steps, state, gql, snapshot)
    for handle in [COLORFILL_HANDLE, *(p.handle for p in PRODUCT_LINES)]:
        c = gql(VERIFY_COLLECTION, {"handle": handle, "publication": ONLINE_STORE_PUBLICATION})
        c = c["collectionByIdentifier"]
        statuses = [p["status"] for p in c.pop("products")["nodes"]]
        c["activeMembers"] = statuses.count("ACTIVE")
        print(json.dumps(c))
    for m in gql(VERIFY_MENUS)["menus"]["nodes"]:
        if m["handle"] in {menu.handle for menu in MENUS}:
            print(json.dumps(m))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
