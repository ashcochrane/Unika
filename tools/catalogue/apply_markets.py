"""Bring markets, market catalogs and locations to the spec's blended-store structure.

Target state (spec "Markets and catalogs"):
- `new-zealand-trade` (B2B) matches company locations in NZ only, not all company locations.
- The draft `australia` region market is deleted (no AU retail).
- `au-trade` "Australia (Trade)": B2B, company locations in AU, AUD, DRAFT (off), with market
  catalog "Australia Trade" (slot 2) and an AUD price list at a 0% adjustment.
- Location "Australia Warehouse" (country AU; the owner supplies the full address later).

Prices, publications and the NZ Trade price-list adjustment are Task 11. The `nz` retail market
is never touched. Once `au-trade` exists its status is left alone: turning AU on is the owner's.

A B2B market narrowed by country is a company-location condition of ALL plus a region
condition (Shopify's "B2B market for all company locations located in <country>").

`python -m tools.catalogue.apply_markets` prints the planned mutations;
`--apply` snapshots the store, runs them, then reads markets/catalogs/locations back.
"""
from __future__ import annotations

import argparse
import json
from dataclasses import dataclass, field
from typing import Callable, Sequence

from tools.catalogue.diff import AU_TRADE_CATALOG
from tools.catalogue.shopify import ShopifyError, snapshot_name
from tools.catalogue.store import StoreState

NZ_TRADE_HANDLE = "new-zealand-trade"
AU_REGION_HANDLE = "australia"
AU_MARKET_HANDLE = "au-trade"
AU_MARKET_NAME = "Australia (Trade)"
AU_WAREHOUSE = "Australia Warehouse"
MAX_MARKET_CATALOGS = 2  # Grow allows 3; slot 3 is never spent

# Every mutation below was validated with the Shopify AI Toolkit validator (admin 2026-10).
MARKET_UPDATE = """mutation MarketUpdate($id: ID!, $input: MarketUpdateInput!) {
  marketUpdate(id: $id, input: $input) { market { id handle status conditions {
    regionsCondition { regions(first: 10) { nodes { ... on MarketRegionCountry { code } } } }
    companyLocationsCondition { applicationLevel } } } userErrors { field message code } } }"""

MARKET_DELETE = """mutation MarketDelete($id: ID!) {
  marketDelete(id: $id) { deletedId userErrors { field message code } } }"""

MARKET_CREATE = """mutation MarketCreate($input: MarketCreateInput!) {
  marketCreate(input: $input) { market { id handle name status type
    currencySettings { baseCurrency { currencyCode } localCurrencies } } userErrors { field message code } } }"""

CATALOG_CREATE = """mutation CatalogCreate($input: CatalogCreateInput!) {
  catalogCreate(input: $input) { catalog { id title status } userErrors { field message code } } }"""

PRICE_LIST_CREATE = """mutation PriceListCreate($input: PriceListCreateInput!) {
  priceListCreate(input: $input) { priceList { id name currency parent { adjustment { type value } } }
    userErrors { field message code } } }"""

LOCATION_ADD = """mutation LocationAdd($input: LocationAddInput!) {
  locationAdd(input: $input) { location { id name isActive address { countryCode } }
    userErrors { field message code } } }"""

VERIFY_QUERY = """query Verify {
  markets(first: 20) { nodes { handle name type status
    conditions { regionsCondition { regions(first: 10) { nodes { ... on MarketRegionCountry { code } } } }
      companyLocationsCondition { applicationLevel } }
    currencySettings { baseCurrency { currencyCode } }
    catalogs(first: 5) { nodes { title } } } }
  catalogs(first: 20, type: MARKET) { nodes { title status
    priceList { name currency parent { adjustment { type value } } } } }
  locations(first: 20, includeInactive: true) { nodes { name isActive address { countryCode } } } }"""


class MarketsError(Exception):
    pass


@dataclass(frozen=True)
class Ref:
    """An id returned by an earlier step, filled in at apply time."""
    name: str


@dataclass
class Step:
    describe: str
    mutation: str  # root field, e.g. "marketCreate"
    query: str
    variables: dict
    result: tuple[str, ...] = ()  # path from the mutation payload to the id this step yields
    yields: str | None = None  # Ref name the id is stored under
    optional: bool = False  # a rejection is reported and the run carries on
    pending_note: str = ""


def _check_company_locations(store: StoreState) -> None:
    bad = [c for c in store.company_locations if c.country != "NZ"]
    if bad:
        listed = ", ".join(f"{c.id} ({c.country or 'no country'})" for c in bad)
        raise MarketsError(f"narrowing {NZ_TRADE_HANDLE} to NZ would drop company locations "
                           f"outside NZ: {listed}")


def plan(store: StoreState) -> list[Step]:
    markets = {m.handle: m for m in store.markets}
    steps: list[Step] = []

    nz_trade = markets.get(NZ_TRADE_HANDLE)
    if nz_trade is None:
        raise MarketsError(f"market {NZ_TRADE_HANDLE!r} not found")
    if nz_trade.company_location_level != "ALL" or set(nz_trade.region_codes) - {"NZ"}:
        raise MarketsError(f"{NZ_TRADE_HANDLE}: unexpected conditions (company locations "
                           f"{nz_trade.company_location_level}, regions {nz_trade.region_codes})")
    if "NZ" not in nz_trade.region_codes:
        _check_company_locations(store)  # only matters while narrowing; AU companies may exist after
        steps.append(Step(
            f"narrow {NZ_TRADE_HANDLE} to company locations in NZ", "marketUpdate", MARKET_UPDATE,
            {"id": nz_trade.id, "input": {"conditions": {"conditionsToAdd": {
                "regionsCondition": {"regions": [{"countryCode": "NZ"}]}}}}}))

    au_region = markets.get(AU_REGION_HANDLE)
    if au_region is not None:
        if (au_region.type, au_region.status, au_region.catalog_ids) != ("REGION", "DRAFT", ()):
            raise MarketsError(f"refusing to delete {AU_REGION_HANDLE!r}: expected a DRAFT region market "
                               f"with no catalogs, found {au_region.type} {au_region.status} "
                               f"catalogs={au_region.catalog_ids}")
        steps.append(Step(f"delete draft region market {AU_REGION_HANDLE}", "marketDelete", MARKET_DELETE,
                          {"id": au_region.id}))

    au_trade = markets.get(AU_MARKET_HANDLE)
    if au_trade is None:
        au_market_id: str | Ref = Ref("au-market")
        steps.append(Step(
            f"create B2B market {AU_MARKET_HANDLE} (AU company locations, AUD, DRAFT)", "marketCreate",
            MARKET_CREATE,
            {"input": {"name": AU_MARKET_NAME, "handle": AU_MARKET_HANDLE, "status": "DRAFT",
                       "conditions": {"regionsCondition": {"regions": [{"countryCode": "AU"}]},
                                      "companyLocationsCondition": {"applicationLevel": "ALL"}},
                       "currencySettings": {"baseCurrency": "AUD", "localCurrencies": False}}},
            result=("marketCreate", "market", "id"), yields="au-market"))
    else:
        au_market_id = au_trade.id

    au_catalog = store.catalog(AU_TRADE_CATALOG)
    if au_catalog is None:
        if len(store.catalogs) >= MAX_MARKET_CATALOGS:
            raise MarketsError(f"creating {AU_TRADE_CATALOG!r} would spend a third market catalog slot "
                               f"(have: {', '.join(c.title for c in store.catalogs)})")
        steps.append(Step(
            f"create market catalog {AU_TRADE_CATALOG!r} for {AU_MARKET_HANDLE}", "catalogCreate",
            CATALOG_CREATE,
            {"input": {"title": AU_TRADE_CATALOG, "status": "ACTIVE", "context": {"marketIds": [au_market_id]}}},
            result=("catalogCreate", "catalog", "id"), yields="au-catalog"))
        au_catalog_id: str | Ref = Ref("au-catalog")
    else:
        if AU_MARKET_HANDLE not in au_catalog.market_handles:
            raise MarketsError(f"catalog {AU_TRADE_CATALOG!r} exists but is not linked to {AU_MARKET_HANDLE}")
        au_catalog_id = au_catalog.id
    if au_catalog is None or au_catalog.price_list is None:
        steps.append(Step(
            f"create AUD price list (0% adjustment) on {AU_TRADE_CATALOG!r}", "priceListCreate",
            PRICE_LIST_CREATE,
            {"input": {"name": AU_TRADE_CATALOG, "currency": "AUD", "catalogId": au_catalog_id,
                       "parent": {"adjustment": {"type": "PERCENTAGE_DECREASE", "value": 0}}}}))

    if not any(loc.name == AU_WAREHOUSE for loc in store.locations):
        steps.append(Step(
            f"add location {AU_WAREHOUSE!r} (country AU only; full address pending from owner)",
            "locationAdd", LOCATION_ADD,
            {"input": {"name": AU_WAREHOUSE, "address": {"countryCode": "AU"}}},
            optional=True,
            pending_note=f"{AU_WAREHOUSE} not created — PENDING the owner's address"))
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
        return ["nothing to do: markets, catalogs and locations are at the target state"]
    return [f"{i}. {s.describe}\n   {s.mutation} {json.dumps(_show(s.variables), sort_keys=True)}"
            for i, s in enumerate(steps, 1)]


def apply(steps: Sequence[Step], gql: Callable[..., dict]) -> dict[str, str]:
    ids: dict[str, str] = {}
    for s in steps:
        try:
            data = gql(s.query, _resolve(s.variables, ids), mutation=True)
        except ShopifyError as e:
            if not s.optional:
                raise
            print(f"{s.pending_note}: Shopify said: {e}")
            continue
        if s.yields:
            node = data
            for key in s.result:
                node = node[key]
            ids[s.yields] = node
        print(f"done: {s.describe}")
    return ids


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="run the mutations (default: print the plan)")
    args = ap.parse_args(argv)

    from tools.catalogue.shopify import gql, snapshot
    from tools.catalogue.store import fetch_store

    store = fetch_store()
    for c in store.company_locations:
        print(f"company location {c.id}: {c.country or 'no country'}")
    steps = plan(store)
    for line in describe(steps):
        print(line)
    if not args.apply or not steps:
        return 0
    path = snapshot(snapshot_name("apply_markets"), store.to_dict())
    print(f"snapshot: {path}")
    apply(steps, gql)
    print(json.dumps(gql(VERIFY_QUERY), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
