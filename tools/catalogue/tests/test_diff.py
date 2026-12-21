import re
from dataclasses import replace
from decimal import Decimal

from tools.catalogue.diff import AU_TRADE_CATALOG, NZ_TRADE_CATALOG, PriceChange, diff
from tools.catalogue.model import ProductSpec, VariantSpec
from tools.catalogue.store import (
    LiveCatalog, LivePriceList, LiveProduct, LiveVariant, Redirect, StoreState,
)

D = Decimal


def vspec(sku, store="13.38", nz="11.65", au=None, options=("Single",), units=1):
    return VariantSpec(sku=sku, options=options, store_price=D(store), nz_trade=D(nz),
                       au_trade=None if au is None else D(au), units=units, weight_kg=None,
                       barcode=None, multipack_of=None)


def pspec(handle, variants, *, status="ACTIVE", markets=("nz", "nz-trade"), template="colorfill",
          option_names=("Pack",), redirect_from=()):
    return ProductSpec(
        handle=handle, title=handle.title(), product_type="ColorFill", option_names=option_names,
        variants=variants, status=status, markets=frozenset(markets), metafields={},
        template_suffix=template, tags=("ColorFill",), redirect_from=redirect_from,
        category_gid="gid://shopify/TaxonomyCategory/ha-1-8", seo_title="", seo_description="",
    )


def store_from(desired):
    """The store as it would be once `desired` had been applied in full."""
    products, nz_fixed, au_fixed, redirects = [], {}, {}, []
    for i, p in enumerate(desired):
        variants = []
        for j, v in enumerate(p.variants):
            vid = f"gid://shopify/ProductVariant/{i}{j}"
            variants.append(LiveVariant(id=vid, sku=v.sku, title=" / ".join(v.options),
                                        options=v.options, price=v.store_price))
            if "nz-trade" in p.markets:
                nz_fixed[vid] = v.nz_trade
            if v.au_trade is not None:
                au_fixed[vid] = v.au_trade
        products.append(LiveProduct(
            id=f"gid://shopify/Product/{i}", handle=p.handle, title=p.title, status=p.status,
            template_suffix=p.template_suffix, option_names=p.option_names, media_count=1,
            variants=variants))
        redirects += [Redirect(path=f"/products/{old}", target=f"/products/{p.handle}")
                      for old in p.redirect_from]
    return StoreState(products=products, catalogs=[catalog(NZ_TRADE_CATALOG, nz_fixed),
                                                   catalog(AU_TRADE_CATALOG, au_fixed, "AUD")],
                      redirects=redirects)


def catalog(title, fixed, currency="NZD"):
    return LiveCatalog(id=f"gid://shopify/MarketCatalog/{title}", title=title, status="ACTIVE",
                       market_handles=(), price_list=LivePriceList(
                           id=f"gid://shopify/PriceList/{title}", name=title, currency=currency,
                           adjustment_type="PERCENTAGE_DECREASE", adjustment_value=D("0"),
                           fixed_prices_count=len(fixed), fixed_prices=dict(fixed)))


def live_product(handle, variants, **kw):
    fields = dict(id=f"gid://shopify/Product/{handle}", handle=handle, title=handle.title(),
                  status="ACTIVE", template_suffix="colorfill", option_names=("Pack",),
                  media_count=1, variants=variants)
    return LiveProduct(**{**fields, **kw})


def test_unknown_live_variant_is_reported_not_touched():
    desired = [pspec("colorfill-tavira", [vspec("A-1")])]
    store = store_from(desired)
    store.products[0].variants.append(
        LiveVariant(id="gid://shopify/ProductVariant/99", sku="MYSTERY-1", title="Odd",
                    options=("Odd",), price=D("5.00")))

    cs = diff(desired, store)

    assert cs.unknown_variants == ["MYSTERY-1"]
    assert cs.update_products == []
    assert cs.create_products == []
    assert all(pc.sku != "MYSTERY-1" for pc in cs.price_changes)


def test_existing_sku_is_update_not_create():
    desired = [pspec("colorfill-tavira", [vspec("A-1", store="14.00"), vspec("A-9", options=("Outer of 9",))])]
    store = store_from(desired)
    live = store.products[0]
    live.variants = [replace(live.variants[0], price=D("13.00"))]  # A-9 not on the store yet

    cs = diff(desired, store)

    assert cs.create_products == []
    [update] = cs.update_products
    assert update.handle == "colorfill-tavira"
    assert [v.sku for v in update.new_variants] == ["A-9"]
    assert PriceChange("A-1", "store", D("13.00"), D("14.00")) in cs.price_changes


def test_rerun_after_apply_is_empty():
    desired = [
        pspec("colorfill-tavira", [vspec("A-1", au="11.61"), vspec("A-9", options=("Outer of 9",))],
              redirect_from=("colorfill-tube-tavira",), markets=("nz", "nz-trade", "au-trade")),
        pspec("drainer-jig", [vspec("J-1", options=("Default Title",))], status="DRAFT", template=None,
              option_names=("Title",), markets=()),
    ]

    cs = diff(desired, store_from(desired))

    assert cs.is_empty()
    assert (cs.create_products, cs.update_products, cs.price_changes, cs.unknown_variants,
            cs.redirects_to_create) == ([], [], [], [], [])


def test_price_equal_to_2dp_is_no_change():
    desired = [pspec("colorfill-tavira", [vspec("A-1", store="17.345585", nz="15.107445")])]
    store = store_from(desired)
    store.products[0].variants[0] = replace(store.products[0].variants[0], price=D("17.35"))
    store.catalogs[0].price_list.fixed_prices[store.products[0].variants[0].id] = D("15.11")

    assert diff(desired, store).price_changes == []


def test_new_handle_is_create_priced_against_live_variant_with_same_sku():
    desired = [pspec("colorfill-tavira", [vspec("A-1", store="14.00", nz="12.00", au="11.61")],
                     markets=("nz", "nz-trade", "au-trade"))]
    old = live_product("colorfill-tube-tavira", [
        LiveVariant(id="gid://shopify/ProductVariant/7", sku="A-1", title="Single",
                    options=("Single",), price=D("13.00"))])
    store = StoreState(products=[old], catalogs=[catalog(NZ_TRADE_CATALOG, {})])

    cs = diff(desired, store)

    assert [p.handle for p in cs.create_products] == ["colorfill-tavira"]
    assert cs.update_products == []
    assert cs.unknown_variants == []
    assert set(cs.price_changes) == {
        PriceChange("A-1", "store", D("13.00"), D("14.00")),
        PriceChange("A-1", "nz-trade", None, D("12.00")),
        PriceChange("A-1", "au-trade", None, D("11.61")),  # no AU catalog yet
    }


def test_template_and_option_name_drift_is_an_update():
    desired = [pspec("drainer-jig", [vspec("J-1", options=("Default Title",))], template="drainer-jig",
                     option_names=("Title",))]
    store = store_from(desired)
    store.products[0].template_suffix = None
    store.products[0].option_names = ("Size",)

    [update] = diff(desired, store).update_products

    assert update.changes == {"template_suffix": (None, "drainer-jig"), "option_names": (("Size",), ("Title",))}


def test_variant_option_value_drift_is_an_update():
    desired = [pspec("colorfill-tavira", [vspec("A-1", options=("Single",))])]
    store = store_from(desired)
    store.products[0].variants[0] = replace(store.products[0].variants[0], options=("1",))

    [update] = diff(desired, store).update_products

    assert update.variant_options == {"A-1": (("1",), ("Single",))}


def test_nz_trade_price_only_for_nz_trade_products():
    desired = [pspec("drainer-jig", [vspec("J-1")], markets=())]
    store = store_from(desired)
    store.catalogs = []

    assert diff(desired, store).price_changes == []


def test_redirect_missing_or_pointing_elsewhere_is_created():
    desired = [pspec("colorfill-tavira", [vspec("A-1")],
                     redirect_from=("colorfill-tube-tavira", "colorfill-tube-tavira-copy"))]
    store = store_from(desired)
    store.redirects = [Redirect(path="/products/colorfill-tube-tavira-copy", target="/collections/all")]

    assert diff(desired, store).redirects_to_create == [
        Redirect("/products/colorfill-tube-tavira", "/products/colorfill-tavira"),
        Redirect("/products/colorfill-tube-tavira-copy", "/products/colorfill-tavira"),
    ]


def test_store_state_round_trips_through_json():
    desired = [pspec("colorfill-tavira", [vspec("A-1", au="11.61")], markets=("nz", "nz-trade", "au-trade"),
                     redirect_from=("colorfill-tube-tavira",))]
    store = store_from(desired)

    assert StoreState.from_dict(store.to_dict()) == store


def fake_gql(pages):
    """gql stand-in: each root field returns its pages in order, following `after`."""
    calls = []

    def gql(query, variables):
        calls.append((query, variables))
        root = re.search(r"\{\s*(\w+)\(", query).group(1)  # the query's top-level field
        seq = pages[root]
        i = 0 if variables["after"] is None else int(variables["after"])
        nodes = seq[i]
        conn = {"nodes": nodes, "pageInfo": {"hasNextPage": i + 1 < len(seq), "endCursor": str(i + 1)}}
        return {root: {"prices": conn} if root == "priceList" else conn}

    gql.calls = calls
    return gql


def product_node(handle, sku):
    return {"id": f"gid://shopify/Product/{handle}", "handle": handle, "title": handle, "status": "ACTIVE",
            "templateSuffix": "", "options": [{"name": "Pack", "position": 1}], "mediaCount": {"count": 2},
            "variants": {"pageInfo": {"hasNextPage": False}, "nodes": [
                {"id": f"gid://shopify/ProductVariant/{sku}", "sku": sku, "title": "Single", "price": "13.38",
                 "selectedOptions": [{"name": "Pack", "value": "Single"}]}]}}


def test_fetch_store_follows_cursors_and_reads_fixed_prices():
    from tools.catalogue.store import fetch_store

    gql = fake_gql({
        "products": [[product_node("a", "A-1")], [product_node("b", "B-1")]],
        "catalogs": [[{"id": "gid://shopify/MarketCatalog/1", "title": NZ_TRADE_CATALOG, "status": "ACTIVE",
                       "markets": {"nodes": [{"handle": "new-zealand-trade"}]},
                       "priceList": {"id": "gid://shopify/PriceList/1", "name": "NZT", "currency": "NZD",
                                     "fixedPricesCount": 2,
                                     "parent": {"adjustment": {"type": "PERCENTAGE_DECREASE", "value": 0}}}}]],
        "priceList": [[{"variant": {"id": "gid://shopify/ProductVariant/A-1", "sku": "A-1"},
                        "price": {"amount": "11.65", "currencyCode": "NZD"}}],
                      [{"variant": {"id": "gid://shopify/ProductVariant/B-1", "sku": "B-1"},
                        "price": {"amount": "9.00", "currencyCode": "NZD"}}]],
        "markets": [[]], "locations": [[]], "urlRedirects": [[]],
        "companyLocations": [[{"id": "gid://shopify/CompanyLocation/1", "shippingAddress": None,
                               "billingAddress": {"countryCode": "NZ"}}]],
    })

    store = fetch_store(gql)

    assert [p.handle for p in store.products] == ["a", "b"]
    assert store.products[0].template_suffix is None and store.products[0].media_count == 2
    assert store.catalog(NZ_TRADE_CATALOG).price_list.fixed_prices == {
        "gid://shopify/ProductVariant/A-1": D("11.65"), "gid://shopify/ProductVariant/B-1": D("9.00")}
    assert store.company_locations[0].country == "NZ"
    assert all(not q.lstrip().startswith("mutation") for q, _ in gql.calls)


def test_laminate_matches_keyed_by_colour_number_with_range_and_name():
    from tools.catalogue.store import fetch_laminate_matches

    def lam(rng, name, code):
        return {"range": {"value": rng}, "name": {"value": name},
                "reference": {"reference": {"colorfillCode": {"value": code}}}}

    gql = fake_gql({"metaobjects": [[lam("Arborite", "Mont Blanc", "CF025"), lam("Formica", "Tavira", "CF025")],
                                    [lam("Laminex", "No Match", None)]]})

    assert fetch_laminate_matches(gql) == {"025": ["Arborite Mont Blanc", "Formica Tavira"]}
