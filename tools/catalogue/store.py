"""Read-only snapshot of the live store: products, market catalogs and their price lists,
markets, locations, URL redirects, company locations — plus laminate colour matches.

Every query here was validated with the Shopify AI Toolkit validator (admin 2026-10).
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from decimal import Decimal
from typing import Callable, Iterator

PAGE = 100

PRODUCTS_QUERY = """query Products($after: String) { products(first: 100, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { id handle title status templateSuffix options { name position } mediaCount { count }
    variants(first: 100) { pageInfo { hasNextPage } nodes { id sku title price selectedOptions { name value } } } } } }"""

CATALOGS_QUERY = """query Catalogs($after: String) { catalogs(first: 100, after: $after, type: MARKET) {
  pageInfo { hasNextPage endCursor }
  nodes { id title status ... on MarketCatalog { markets(first: 10) { nodes { handle } } }
    priceList { id name currency fixedPricesCount parent { adjustment { type value } } } } } }"""

FIXED_PRICES_QUERY = """query FixedPrices($id: ID!, $after: String) { priceList(id: $id) {
  prices(first: 100, after: $after, originType: FIXED) { pageInfo { hasNextPage endCursor }
    nodes { variant { id sku } price { amount currencyCode } } } } }"""

MARKETS_QUERY = """query Markets($after: String) { markets(first: 100, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { id handle name type status
    conditions {
      regionsCondition { regions(first: 250) { nodes { ... on MarketRegionCountry { code } } } }
      companyLocationsCondition { applicationLevel companyLocations(first: 250) { nodes { id } } } }
    catalogs(first: 10) { nodes { id title } } } } }"""

LOCATIONS_QUERY = """query Locations($after: String) { locations(first: 100, after: $after, includeInactive: true) {
  pageInfo { hasNextPage endCursor } nodes { id name isActive address { countryCode } } } }"""

REDIRECTS_QUERY = """query Redirects($after: String) { urlRedirects(first: 100, after: $after) {
  pageInfo { hasNextPage endCursor } nodes { id path target } } }"""

# Only id and country: Task 7 needs the country, and names/addresses are customer data.
COMPANY_LOCATIONS_QUERY = """query CompanyLocations($after: String) { companyLocations(first: 100, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { id shippingAddress { countryCode } billingAddress { countryCode } } } }"""

LAMINATES_QUERY = """query Laminates($after: String) { metaobjects(type: "laminates", first: 100, after: $after) {
  pageInfo { hasNextPage endCursor }
  nodes { range: field(key: "range") { value } name: field(key: "name") { value }
    reference: field(key: "reference") { reference { ... on Metaobject {
      colorfillCode: field(key: "colorfill_code") { value } } } } } } }"""


class StoreError(Exception):
    pass


@dataclass(frozen=True)
class LiveVariant:
    id: str
    sku: str
    title: str
    options: tuple[str, ...]
    price: Decimal


@dataclass
class LiveProduct:
    id: str
    handle: str
    title: str
    status: str
    template_suffix: str | None
    option_names: tuple[str, ...]
    media_count: int
    variants: list[LiveVariant]


@dataclass
class LivePriceList:
    id: str
    name: str
    currency: str
    adjustment_type: str | None
    adjustment_value: Decimal | None
    fixed_prices_count: int
    fixed_prices: dict[str, Decimal]  # variant id -> fixed price


@dataclass
class LiveCatalog:
    id: str
    title: str
    status: str
    market_handles: tuple[str, ...]
    price_list: LivePriceList | None


@dataclass
class LiveMarket:
    id: str
    handle: str
    name: str
    type: str
    status: str
    region_codes: tuple[str, ...]
    company_location_level: str | None  # e.g. "ALL"; None when not a company-location market
    company_location_ids: tuple[str, ...]
    catalog_ids: tuple[str, ...]

    @property
    def enabled(self) -> bool:
        return self.status == "ACTIVE"


@dataclass(frozen=True)
class LiveLocation:
    id: str
    name: str
    is_active: bool
    country: str | None


@dataclass(frozen=True)
class Redirect:
    path: str
    target: str
    id: str | None = field(default=None, compare=False)


@dataclass(frozen=True)
class CompanyLocation:
    id: str
    country: str | None  # shipping address country, else billing


@dataclass
class StoreState:
    products: list[LiveProduct] = field(default_factory=list)
    catalogs: list[LiveCatalog] = field(default_factory=list)
    markets: list[LiveMarket] = field(default_factory=list)
    locations: list[LiveLocation] = field(default_factory=list)
    redirects: list[Redirect] = field(default_factory=list)
    company_locations: list[CompanyLocation] = field(default_factory=list)

    def catalog(self, title: str) -> LiveCatalog | None:
        return next((c for c in self.catalogs if c.title == title), None)

    def to_dict(self) -> dict:
        return _jsonable(asdict(self))

    @classmethod
    def from_dict(cls, d: dict) -> StoreState:
        def price_list(p):
            if p is None:
                return None
            return LivePriceList(**{**p, "adjustment_value": _dec(p["adjustment_value"]),
                                    "fixed_prices": {k: Decimal(v) for k, v in p["fixed_prices"].items()}})

        return cls(
            products=[LiveProduct(**{**p, "option_names": tuple(p["option_names"]), "variants": [
                LiveVariant(**{**v, "options": tuple(v["options"]), "price": Decimal(v["price"])})
                for v in p["variants"]]}) for p in d["products"]],
            catalogs=[LiveCatalog(**{**c, "market_handles": tuple(c["market_handles"]),
                                     "price_list": price_list(c["price_list"])}) for c in d["catalogs"]],
            markets=[LiveMarket(**{**m, **{k: tuple(m[k]) for k in
                                           ("region_codes", "company_location_ids", "catalog_ids")}})
                     for m in d["markets"]],
            locations=[LiveLocation(**x) for x in d["locations"]],
            redirects=[Redirect(**x) for x in d["redirects"]],
            company_locations=[CompanyLocation(**x) for x in d["company_locations"]],
        )



def _dec(value) -> Decimal | None:
    return None if value is None else Decimal(str(value))


def _jsonable(value):
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


# --- fetching ---------------------------------------------------------------------------

Gql = Callable[..., dict]


def _pages(gql: Gql, query: str, root: str, variables: dict | None = None) -> Iterator[dict]:
    after = None
    while True:
        data = gql(query, {**(variables or {}), "after": after})
        conn = data[root]
        if root == "priceList":
            conn = conn["prices"]
        yield from conn["nodes"]
        if not conn["pageInfo"]["hasNextPage"]:
            return
        after = conn["pageInfo"]["endCursor"]


def _product(n: dict) -> LiveProduct:
    if n["variants"]["pageInfo"]["hasNextPage"]:
        raise StoreError(f"{n['handle']}: more than {PAGE} variants")
    return LiveProduct(
        id=n["id"], handle=n["handle"], title=n["title"], status=n["status"],
        template_suffix=n["templateSuffix"] or None,
        option_names=tuple(o["name"] for o in sorted(n["options"], key=lambda o: o["position"])),
        media_count=n["mediaCount"]["count"],
        variants=[LiveVariant(id=v["id"], sku=v["sku"] or "", title=v["title"],
                              options=tuple(o["value"] for o in v["selectedOptions"]),
                              price=Decimal(v["price"])) for v in n["variants"]["nodes"]],
    )


def _catalog(gql: Gql, n: dict) -> LiveCatalog:
    pl = n["priceList"]
    price_list = None
    if pl:
        adj = (pl.get("parent") or {}).get("adjustment") or {}
        fixed = {p["variant"]["id"]: Decimal(p["price"]["amount"])
                 for p in _pages(gql, FIXED_PRICES_QUERY, "priceList", {"id": pl["id"]})}
        price_list = LivePriceList(
            id=pl["id"], name=pl["name"], currency=pl["currency"], adjustment_type=adj.get("type"),
            adjustment_value=_dec(adj.get("value")), fixed_prices_count=pl["fixedPricesCount"],
            fixed_prices=fixed)
    return LiveCatalog(id=n["id"], title=n["title"], status=n["status"],
                       market_handles=tuple(m["handle"] for m in n.get("markets", {}).get("nodes", [])),
                       price_list=price_list)


def _market(n: dict) -> LiveMarket:
    cond = n["conditions"] or {}
    regions = cond.get("regionsCondition") or {}
    companies = cond.get("companyLocationsCondition") or {}
    return LiveMarket(
        id=n["id"], handle=n["handle"], name=n["name"], type=n["type"], status=n["status"],
        region_codes=tuple(r["code"] for r in (regions.get("regions") or {}).get("nodes", []) if r.get("code")),
        company_location_level=companies.get("applicationLevel"),
        company_location_ids=tuple(c["id"] for c in (companies.get("companyLocations") or {}).get("nodes", [])),
        catalog_ids=tuple(c["id"] for c in n["catalogs"]["nodes"]),
    )


def _country(n: dict) -> str | None:
    for key in ("shippingAddress", "billingAddress"):
        if n.get(key) and n[key].get("countryCode"):
            return n[key]["countryCode"]
    return None


def fetch_store(gql: Gql | None = None) -> StoreState:
    if gql is None:
        from tools.catalogue.shopify import gql
    return StoreState(
        products=[_product(n) for n in _pages(gql, PRODUCTS_QUERY, "products")],
        catalogs=[_catalog(gql, n) for n in _pages(gql, CATALOGS_QUERY, "catalogs")],
        markets=[_market(n) for n in _pages(gql, MARKETS_QUERY, "markets")],
        locations=[LiveLocation(id=n["id"], name=n["name"], is_active=n["isActive"],
                                country=(n.get("address") or {}).get("countryCode"))
                   for n in _pages(gql, LOCATIONS_QUERY, "locations")],
        redirects=[Redirect(path=n["path"], target=n["target"], id=n["id"])
                   for n in _pages(gql, REDIRECTS_QUERY, "urlRedirects")],
        company_locations=[CompanyLocation(id=n["id"], country=_country(n))
                           for n in _pages(gql, COMPANY_LOCATIONS_QUERY, "companyLocations")],
    )


def fetch_laminate_matches(gql: Gql | None = None) -> dict[str, list[str]]:
    """ColorFill colour key ('402') -> laminate display names ('<range> <name>'), store order."""
    if gql is None:
        from tools.catalogue.shopify import gql
    from tools.catalogue.colorfill import colour_key

    matches: dict[str, list[str]] = {}
    for n in _pages(gql, LAMINATES_QUERY, "metaobjects"):
        ref = (n.get("reference") or {}).get("reference") or {}
        code = ((ref.get("colorfillCode") or {}).get("value") or "").strip()
        name = " ".join(x for x in ((n.get("range") or {}).get("value"), (n.get("name") or {}).get("value")) if x)
        if not code or not name:
            continue
        try:
            key = colour_key(code)
        except ValueError:
            continue
        if name not in matches.setdefault(key, []):
            matches[key].append(name)
    return matches
