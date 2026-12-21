import pytest

from tools.catalogue.apply_markets import (
    AU_MARKET_HANDLE, AU_WAREHOUSE, MarketsError, NZ_TRADE_HANDLE, apply, plan,
)
from tools.catalogue.diff import AU_TRADE_CATALOG, NZ_TRADE_CATALOG
from tools.catalogue.shopify import ShopifyError
from tools.catalogue.store import (
    CompanyLocation, LiveCatalog, LiveLocation, LiveMarket, LivePriceList, StoreState,
)

NZ_RETAIL_ID = "gid://shopify/Market/1"
NZ_TRADE_ID = "gid://shopify/Market/2"
AU_REGION_ID = "gid://shopify/Market/3"
AU_TRADE_ID = "gid://shopify/Market/4"


def market(id, handle, *, type="REGION", status="ACTIVE", regions=(), level=None, catalogs=()):
    return LiveMarket(id=id, handle=handle, name=handle, type=type, status=status, region_codes=regions,
                      company_location_level=level, company_location_ids=(), catalog_ids=catalogs)


def catalog(id, title, handles, currency="NZD"):
    pl = LivePriceList(id=f"{id}-pl", name=title, currency=currency, adjustment_type="PERCENTAGE_DECREASE",
                       adjustment_value=None, fixed_prices_count=0, fixed_prices={})
    return LiveCatalog(id=id, title=title, status="ACTIVE", market_handles=handles, price_list=pl)


NZ_TRADE_CAT = catalog("gid://shopify/MarketCatalog/10", NZ_TRADE_CATALOG, (NZ_TRADE_HANDLE,))
MAUNGATUROTO = LiveLocation(id="gid://shopify/Location/1", name="Maungaturoto Warehouse", is_active=True,
                            country="NZ")


def live_today(**kw) -> StoreState:
    """The store as it was before Task 7."""
    state = StoreState(
        markets=[
            market(AU_REGION_ID, "australia", status="DRAFT", regions=("AU",)),
            market(NZ_RETAIL_ID, "nz", regions=("NZ",)),
            market(NZ_TRADE_ID, NZ_TRADE_HANDLE, type="COMPANY_LOCATION", level="ALL",
                   catalogs=(NZ_TRADE_CAT.id,)),
        ],
        catalogs=[NZ_TRADE_CAT],
        locations=[MAUNGATUROTO],
        company_locations=[CompanyLocation(id="gid://shopify/CompanyLocation/1", country="NZ")],
    )
    for k, v in kw.items():
        setattr(state, k, v)
    return state


def at_target() -> StoreState:
    au_cat = catalog("gid://shopify/MarketCatalog/11", AU_TRADE_CATALOG, (AU_MARKET_HANDLE,), currency="AUD")
    return live_today(
        markets=[
            market(NZ_RETAIL_ID, "nz", regions=("NZ",)),
            market(NZ_TRADE_ID, NZ_TRADE_HANDLE, type="COMPANY_LOCATION", regions=("NZ",), level="ALL",
                   catalogs=(NZ_TRADE_CAT.id,)),
            market(AU_TRADE_ID, AU_MARKET_HANDLE, type="COMPANY_LOCATION", status="DRAFT", regions=("AU",),
                   level="ALL", catalogs=(au_cat.id,)),
        ],
        catalogs=[NZ_TRADE_CAT, au_cat],
        locations=[MAUNGATUROTO, LiveLocation(id="gid://shopify/Location/2", name=AU_WAREHOUSE,
                                              is_active=True, country="AU")],
    )


def step(steps, mutation):
    found = [s for s in steps if s.mutation == mutation]
    assert len(found) == 1, [s.mutation for s in steps]
    return found[0]


def test_aborts_when_non_nz_company_location_exists():
    state = live_today(company_locations=[
        CompanyLocation(id="gid://shopify/CompanyLocation/1", country="NZ"),
        CompanyLocation(id="gid://shopify/CompanyLocation/2", country="AU")])
    with pytest.raises(MarketsError, match="CompanyLocation/2.*AU"):
        plan(state)


def test_aborts_when_company_location_has_no_country():
    state = live_today(company_locations=[CompanyLocation(id="gid://shopify/CompanyLocation/9", country=None)])
    with pytest.raises(MarketsError, match="CompanyLocation/9"):
        plan(state)


def test_never_creates_third_catalog():
    other = catalog("gid://shopify/MarketCatalog/99", "Something Else", ("nz",))
    with pytest.raises(MarketsError, match="third"):
        plan(live_today(catalogs=[NZ_TRADE_CAT, other]))


def test_au_market_created_disabled():
    steps = plan(live_today())
    create = step(steps, "marketCreate").variables["input"]
    assert create["handle"] == AU_MARKET_HANDLE
    assert create["name"] == "Australia (Trade)"
    assert create["status"] == "DRAFT"
    assert create["conditions"] == {"regionsCondition": {"regions": [{"countryCode": "AU"}]},
                                    "companyLocationsCondition": {"applicationLevel": "ALL"}}
    assert create["currencySettings"] == {"baseCurrency": "AUD", "localCurrencies": False}

    cat = step(steps, "catalogCreate").variables["input"]
    assert cat["title"] == AU_TRADE_CATALOG
    pl = step(steps, "priceListCreate").variables["input"]
    assert pl["currency"] == "AUD"
    assert pl["parent"] == {"adjustment": {"type": "PERCENTAGE_DECREASE", "value": 0}}


def test_nz_trade_narrowed_to_nz_and_au_region_deleted():
    steps = plan(live_today())
    update = step(steps, "marketUpdate")
    assert update.variables == {"id": NZ_TRADE_ID, "input": {"conditions": {"conditionsToAdd": {
        "regionsCondition": {"regions": [{"countryCode": "NZ"}]}}}}}
    assert step(steps, "marketDelete").variables == {"id": AU_REGION_ID}
    # narrowing runs first; the NZ retail market is never touched
    assert steps[0] is update
    assert not any(NZ_RETAIL_ID in str(s.variables) for s in steps)


def test_location_added_with_country_only():
    loc = step(plan(live_today()), "locationAdd")
    assert loc.variables == {"input": {"name": AU_WAREHOUSE, "address": {"countryCode": "AU"}}}
    assert loc.optional


def test_refuses_to_delete_a_live_australia_market():
    state = live_today()
    state.markets[0] = market(AU_REGION_ID, "australia", status="ACTIVE", regions=("AU",))
    with pytest.raises(MarketsError, match="australia"):
        plan(state)


def test_rerun_creates_nothing():
    assert plan(at_target()) == []


def test_apply_feeds_created_ids_forward():
    calls = []
    responses = {
        "marketUpdate": {"marketUpdate": {"market": {"id": NZ_TRADE_ID}}},
        "marketDelete": {"marketDelete": {"deletedId": AU_REGION_ID}},
        "marketCreate": {"marketCreate": {"market": {"id": AU_TRADE_ID}}},
        "catalogCreate": {"catalogCreate": {"catalog": {"id": "gid://shopify/MarketCatalog/11"}}},
        "priceListCreate": {"priceListCreate": {"priceList": {"id": "gid://shopify/PriceList/5"}}},
        "locationAdd": {"locationAdd": {"location": {"id": "gid://shopify/Location/2"}}},
    }

    def fake_gql(query, variables=None, *, mutation=False):
        assert mutation
        name = next(k for k in responses if f"{k}(" in query)
        calls.append((name, variables))
        return responses[name]

    apply(plan(live_today()), fake_gql)
    by_name = dict(calls)
    assert by_name["catalogCreate"]["input"]["context"] == {"marketIds": [AU_TRADE_ID]}
    assert by_name["priceListCreate"]["input"]["catalogId"] == "gid://shopify/MarketCatalog/11"


def test_location_rejection_is_reported_not_fatal(capsys):
    def fake_gql(query, variables=None, *, mutation=False):
        if "locationAdd(" in query:
            raise ShopifyError("Address1 can't be blank")
        return {}

    steps = [s for s in plan(at_target_without_location()) if s.mutation == "locationAdd"]
    apply(steps, fake_gql)
    out = capsys.readouterr().out
    assert "PENDING" in out and "owner" in out


def at_target_without_location() -> StoreState:
    state = at_target()
    state.locations = [MAUNGATUROTO]
    return state


def test_non_nz_company_location_does_not_abort_once_nz_trade_is_narrowed():
    state = at_target()
    state.company_locations = [CompanyLocation(id="gid://shopify/CompanyLocation/2", country="AU")]
    assert plan(state) == []


def test_snapshot_name_is_utc_timestamp_first():
    from datetime import datetime, timezone
    from tools.catalogue.apply_markets import snapshot_name
    name = snapshot_name("apply_markets", now=datetime(2026, 12, 21, 5, 6, 7, tzinfo=timezone.utc))
    assert name == "20261221T050607Z-apply_markets"
