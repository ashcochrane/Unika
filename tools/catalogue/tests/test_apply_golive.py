import json
from dataclasses import replace
from decimal import Decimal

import pytest

from tools.catalogue.apply_golive import (
    STOCK_DONE, GoLiveError, latest_stock_snapshot, Live, VariantStock, check_approvals, plan_prices, plan_publish, plan_redirects,
    plan_retire, plan_stock, reconcile_report, run,
)
from tools.catalogue.diff import AU_TRADE_CATALOG, NZ_TRADE_CATALOG
from tools.catalogue.shopify import ShopifyError
from tools.catalogue.store import LiveLocation, LiveMarket, LiveProduct, LiveVariant, Redirect, StoreState
from tools.catalogue.tests.test_diff import catalog, pspec, vspec

D = Decimal
NZ_LOC = "gid://shopify/Location/nz"
OS, NZP, AUP = "gid://shopify/Publication/os", "gid://shopify/Publication/nzt", "gid://shopify/Publication/aut"
AU_MARKETS = ("nz", "nz-trade", "au-trade")


def pid(handle):
    return f"gid://shopify/Product/{handle}"


def vid(handle, sku):
    return f"gid://shopify/ProductVariant/{handle}/{sku}"


def outer(sku, store, nz, au, units, of):
    return replace(vspec(sku, store, nz, au, options=(f"Outer of {units}",), units=units), multipack_of=of)


def catalogue():
    specs = _catalogue()
    for spec, packs in zip(specs, ("9, 10", "1", "12", "1")):
        spec.metafields = {"pack_qty": packs}
    return specs


def _catalogue():
    return [
        pspec("colorfill-black", [
            vspec("CF402-1", "13.38", "11.65", "11.61"),
            outer("CF402", "104.87", "104.87", "104.45", 9, "CF402-1"),
            vspec("CB402", "17.35", "15.11", "15.05", options=("Box single",)),
            outer("CB402-10", "151.07", "151.07", "150.47", 10, "CB402"),
        ], markets=AU_MARKETS, redirect_from=("colorfill-tube-black",)),
        pspec("colorfill-white", [vspec("CF100-1", "13.38", "11.65")]),
        pspec("topseal-black", [vspec("TS-1", "25.00", "20.00", "19.90"),
                                outer("TS-12", "300.00", "240.00", "238.80", 12, "TS-1")],
              markets=AU_MARKETS, template="topseal"),
        pspec("magic-eraser", [vspec("ME-1", "5.00", "4.00")], status="DRAFT", markets=()),
    ]


def world(done=False, zero_stock="sold-out"):
    """The live store before go-live, or (done=True) after every phase ran with `zero_stock`."""
    specs = {s.handle: s for s in catalogue()}
    prices = {"CF402": "104.87" if done else "90.00", "CB402": "17.35" if done else "16.00",
              "TS-1": "25.00" if done else "20.00"}
    retired = "DRAFT" if done else "ACTIVE"
    white_status = "ACTIVE" if done and zero_stock == "sold-out" else "DRAFT"
    layout = [  # handle, status, [(sku, price)]
        ("colorfill-tube-black", retired, [("CF402", "90.00")]),
        ("colorfill-box", retired, [("CB402", "16.00")]),
        ("magic-eraser", retired, [("ME-1", "5.00")]),
        ("colorfill-black", "ACTIVE" if done else "DRAFT",
         [(v.sku, str(v.store_price)) for v in specs["colorfill-black"].variants]),
        ("colorfill-white", white_status, [("CF100-1", "13.38")]),
        ("topseal-black", "ACTIVE", [("TS-1", prices["TS-1"]), ("TS-12", "300.00")]),
    ]
    products = [LiveProduct(id=pid(h), handle=h, title=h, status=st, template_suffix=None, option_names=("Pack",),
                            media_count=1,
                            variants=[LiveVariant(id=vid(h, s), sku=s, title=s, options=("x",), price=D(p))
                                      for s, p in vs]) for h, st, vs in layout]
    nz_fixed, au_fixed, rules = {}, {}, {}
    if done:
        for h in ("colorfill-black", "colorfill-white", "topseal-black", "magic-eraser"):
            for v in specs[h].variants:
                if "nz-trade" in specs[h].markets:
                    nz_fixed[vid(h, v.sku)] = v.nz_trade
                if v.au_trade is not None and "au-trade" in specs[h].markets:
                    au_fixed[vid(h, v.sku)] = v.au_trade
                if v.multipack_of and "au-trade" in specs[h].markets:
                    rules[vid(h, v.multipack_of)] = (v.units, None, v.units)
    nz_cat = catalog(NZ_TRADE_CATALOG, nz_fixed)
    if not done:
        nz_cat.price_list.adjustment_value = D("5")
    store = StoreState(
        products=products, catalogs=[nz_cat, catalog(AU_TRADE_CATALOG, au_fixed, "AUD")],
        markets=[LiveMarket(id="gid://shopify/Market/au", handle="au-trade", name="Australia (Trade)",
                            type="COMPANY_LOCATION", status="DRAFT", region_codes=("AU",),
                            company_location_level="ALL", company_location_ids=(), catalog_ids=())],
        locations=[LiveLocation(id=NZ_LOC, name="Maungaturoto Warehouse", is_active=True, country="NZ")],
        redirects=[Redirect("/products/colorfill-tube-black", "/products/colorfill-black"),
                   Redirect("/products/colorfill-box", "/collections/colorfill"),
                   Redirect("/products/magic-eraser", "/collections/cleaners")] if done else [],
    )
    status = {p.handle: p.status for p in products}

    def vs(handle, sku, available, *, components=()):
        return VariantStock(variant_id=vid(handle, sku), sku=sku, product_id=pid(handle), handle=handle,
                            product_status=status[handle], inventory_item_id=f"item/{handle}/{sku}",
                            available=available, total=available if not components else 0,
                            requires_components=bool(components), components=tuple(components))

    stock = [
        vs("colorfill-tube-black", "CF402", 0 if done else 18),  # retire zeroes what the stock phase carried
        vs("colorfill-box", "CB402", 0 if done else 4),
        vs("magic-eraser", "ME-1", 99),
        vs("colorfill-black", "CF402-1", 162 if done else 0),
        vs("colorfill-black", "CF402", None, components=[(vid("colorfill-black", "CF402-1"), "CF402-1", 9)]),
        vs("colorfill-black", "CB402", 4 if done else 0),
        vs("colorfill-black", "CB402-10", None, components=[(vid("colorfill-black", "CB402"), "CB402", 10)]),
        vs("colorfill-white", "CF100-1", 0),
        vs("topseal-black", "TS-1", 30),
        vs("topseal-black", "TS-12", 5),
    ]
    live_ids = {p.id for p in products if p.status == "ACTIVE"}
    return Live(
        store=store, stock=stock, au_rules=rules, online_store=OS,
        catalog_publications={NZ_TRADE_CATALOG: NZP, AU_TRADE_CATALOG: None},
        included={OS: set(live_ids), NZP: {p.id for p in products}},
        collections={"colorfill", "cleaners"},
        redirects_csv=[Redirect("/products/colorfill-tube-black", "/products/colorfill-black"),
                       Redirect("/products/colorfill-box", "/collections/colorfill"),
                       Redirect("/products/magic-eraser", "/collections/cleaners")],
        stock_snapshot=plan_stock(world()).completion if done else None,
    )


def before_retire():
    """After prices, stock, publish and redirects: the retiring listings are still ACTIVE and hold the
    stock that was carried; the stock snapshot exists."""
    w = world(done=True)
    for p in w.store.products:
        if retiring_handle(p.handle):
            p.status = "ACTIVE"
    held = {"CF402": 18, "CB402": 4}
    w.stock = [replace(v, product_status="ACTIVE", available=held.get(v.sku, v.available))
               if retiring_handle(v.handle) else v for v in w.stock]
    return w


def retiring_handle(handle):
    return handle in ("colorfill-tube-black", "colorfill-box", "magic-eraser")


def roots(plan):
    return [s.mutation for s in plan.steps]


class Recorder:
    def __init__(self, fail_on=None, responses=None):
        self.events, self.fail_on, self.calls, self.snapshots = [], fail_on, [], []
        self.responses = responses or {}  # mutation root -> payload

    def gql(self, query, variables=None, *, mutation=False):
        assert mutation
        root = query.split("{", 2)[1].split("(")[0].strip()
        self.events.append(("mutation", root))
        self.calls.append((root, variables))
        if self.fail_on is not None and len(self.events) - 1 == self.fail_on:
            raise ShopifyError("boom")
        return self.responses.get(root, {})

    def snapshot(self, name, payload):
        self.events.append(("snapshot", name))
        self.snapshots.append((name, payload))
        return name


# --- approvals --------------------------------------------------------------------------

APPROVED = "# Tool\n\n## Owner approvals\n\n- Prices approved: 2026-12-22\n- Dev theme approved: 2026-12-22\n\n## Next\n"


def test_refuses_without_both_approvals():
    check_approvals(APPROVED)
    with pytest.raises(GoLiveError, match="Dev theme approved"):
        check_approvals(APPROVED.replace("- Dev theme approved: 2026-12-22\n", ""))
    with pytest.raises(GoLiveError, match="Prices approved"):
        check_approvals(APPROVED.replace("Prices approved: 2026-12-22", "Prices approved:"))
    with pytest.raises(GoLiveError, match="Owner approvals"):
        check_approvals("# Tool\n\n- Prices approved: 2026-12-22\n- Dev theme approved: 2026-12-22\n")


# --- prices -----------------------------------------------------------------------------

def test_store_prices_driven_by_diff_and_twins_left_alone():
    p = plan_prices(catalogue(), world())
    store_steps = [s for s in p.steps if s.mutation == "productVariantsBulkUpdate"]
    assert [s.variables for s in store_steps] == [
        {"productId": pid("topseal-black"), "variants": [{"id": vid("topseal-black", "TS-1"), "price": "25.00"}]}]
    assert p.before["store_prices"] == {vid("topseal-black", "TS-1"): {"sku": "TS-1", "handle": "topseal-black",
                                                                       "price": "20.00"}}


def test_fixed_prices_before_adjustment_zero():
    p = plan_prices(catalogue(), world())
    nz_list = world().store.catalog(NZ_TRADE_CATALOG).price_list.id
    nz_fixed = [i for i, s in enumerate(p.steps)
                if s.mutation == "priceListFixedPricesAdd" and s.variables["priceListId"] == nz_list]
    adjust = roots(p).index("priceListUpdate")
    assert nz_fixed and max(nz_fixed) < adjust
    assert p.steps[adjust].variables == {"id": nz_list, "input": {"parent": {"adjustment": {
        "type": "PERCENTAGE_DECREASE", "value": 0}}}}
    prices = [x for i in nz_fixed for x in p.steps[i].variables["prices"]]
    assert len(prices) == 7  # every NZ-active variant; magic-eraser (on hold) excluded
    assert {"variantId": vid("colorfill-black", "CF402"), "price": {"amount": "104.87", "currencyCode": "NZD"}} in prices


def test_au_quantity_rule_equals_pack_qty():
    p = plan_prices(catalogue(), world())
    au_fixed = next(s for s in p.steps if s.mutation == "priceListFixedPricesAdd"
                    and s.variables["prices"][0]["price"]["currencyCode"] == "AUD")
    assert len(au_fixed.variables["prices"]) == 6  # AU-active variants only
    rules = next(s for s in p.steps if s.mutation == "quantityRulesAdd")
    assert sorted(rules.variables["quantityRules"], key=lambda r: r["variantId"]) == sorted([
        {"variantId": vid("colorfill-black", "CF402-1"), "minimum": 9, "increment": 9},
        {"variantId": vid("colorfill-black", "CB402"), "minimum": 10, "increment": 10},
        {"variantId": vid("topseal-black", "TS-1"), "minimum": 12, "increment": 12},
    ], key=lambda r: r["variantId"])
    assert roots(p).index("quantityRulesAdd") < roots(p).index("productVariantsBulkUpdate")


def rule_for(plan, variant_id):
    return next((r for s in plan.steps if s.mutation == "quantityRulesAdd" for r in s.variables["quantityRules"]
                 if r["variantId"] == variant_id), None)


def test_au_quantity_rule_uses_sheet_pack_qty_and_warns_when_store_outers_differ():
    specs = catalogue()
    specs[2].variants.append(outer("TS-6", "150.00", "120.00", "119.40", 6, "TS-1"))  # 6 and 12 outers
    w = world()
    w.store.products[5].variants.append(LiveVariant(id=vid("topseal-black", "TS-6"), sku="TS-6", title="6",
                                                    options=("6",), price=D("150.00")))
    p = plan_prices(specs, w)
    assert not p.blockers
    assert rule_for(p, vid("topseal-black", "TS-1")) == {"variantId": vid("topseal-black", "TS-1"),
                                                         "minimum": 12, "increment": 12}
    warning = next(x for x in p.warnings if "store outers differ from sheet pack qty" in x)
    assert "topseal-black TS-1: store outers 12, 6; sheet pack qty 12" in warning

    specs = catalogue()
    specs[2].metafields = {"pack_qty": "24"}  # the store sells an outer of 12, the sheet says 24
    p = plan_prices(specs, world())
    assert not p.blockers
    assert rule_for(p, vid("topseal-black", "TS-1"))["minimum"] == 24
    assert any("topseal-black TS-1: store outers 12; sheet pack qty 24" in x for x in p.warnings)


@pytest.mark.parametrize("pack_qty", [None, "1"])
def test_au_quantity_rule_blocks_without_a_usable_sheet_pack_qty(pack_qty):
    specs = catalogue()
    specs[2].metafields = {} if pack_qty is None else {"pack_qty": pack_qty}
    p = plan_prices(specs, world())
    assert any("TS-1" in b and "no usable sheet pack qty" in b for b in p.blockers)
    assert rule_for(p, vid("topseal-black", "TS-1")) is None


def test_reconcile_report_counts_planned_and_already_on_twin():
    rows = [{"kind": "existing variant", "sku": "TS-1", "current_store": "NZ$20.00", "new_store": "NZ$25.00"},
            {"kind": "existing variant", "sku": "CF402", "current_store": "NZ$90.00", "new_store": "NZ$104.87"},
            {"kind": "existing variant", "sku": "TS-12", "current_store": "NZ$300.00", "new_store": "NZ$310.00"},
            {"kind": "product change", "sku": "", "current_store": "", "new_store": ""}]
    lines = reconcile_report(rows, catalogue(), world().store)
    text = "\n".join(lines)
    assert "3 existing-variant rows" in text
    assert "1 planned here" in text and "1 already at the new price" in text and "1 MISMATCH" in text
    assert "TS-12" in text


# --- stock ------------------------------------------------------------------------------

def moves(plan):
    return {q["inventoryItemId"]: (q["quantity"], q["changeFromQuantity"])
            for s in plan.steps for q in s.variables["input"]["quantities"]}


def test_stock_bundle_twin_multiplies_by_component_qty():
    p = plan_stock(world())
    assert not p.blockers
    assert moves(p)["item/colorfill-black/CF402-1"] == (162, 0)


def test_stock_plain_twin_copies_qty():
    p = plan_stock(world())
    assert moves(p)["item/colorfill-black/CB402"] == (4, 0)
    assert len(moves(p)) == 2
    assert all(q["locationId"] == NZ_LOC for s in p.steps for q in s.variables["input"]["quantities"])
    assert any("magic-eraser" in line and "no twin" in line for line in p.lines)


def test_stock_negative_source_counts_as_zero():
    w = world()
    w.stock[0] = replace(w.stock[0], available=-3)
    w.stock[3] = replace(w.stock[3], available=5)
    assert moves(plan_stock(w))["item/colorfill-black/CF402-1"] == (0, 5)


def test_stock_refuses_active_target():
    w = world()
    w.stock = [replace(v, product_status="ACTIVE") if v.handle == "colorfill-black" else v for v in w.stock]
    p = plan_stock(w)
    assert any("ACTIVE" in b for b in p.blockers)
    rec = Recorder()
    with pytest.raises(GoLiveError):
        run(p, rec.gql, rec.snapshot, apply=True)
    assert rec.events == []


def test_stock_two_sources_one_target_stops():
    w = world()
    w.stock.append(replace(w.stock[0], variant_id="v/copy", handle="colorfill-tube-black-copy",
                           product_id=pid("colorfill-tube-black-copy"), inventory_item_id="item/copy"))
    p = plan_stock(w)
    assert any("CF402-1" in b and "two sources" in b for b in p.blockers)
    with pytest.raises(GoLiveError):
        run(p, Recorder().gql, Recorder().snapshot, apply=True)


# --- publish ----------------------------------------------------------------------------

def test_publish_requires_a_zero_stock_choice():
    with pytest.raises(GoLiveError, match="zero-stock"):
        plan_publish(catalogue(), world(), None)


def test_publish_sold_out_activates_every_spec_active_product():
    p = plan_publish(catalogue(), world(), "sold-out")
    activated = [s.variables["product"]["id"] for s in p.steps if s.mutation == "productUpdate"]
    assert activated == [pid("colorfill-black"), pid("colorfill-white")]
    assert all(s.variables["product"]["status"] == "ACTIVE" for s in p.steps if s.mutation == "productUpdate")
    published = {s.variables["id"]: [x["publicationId"] for x in s.variables["input"]]
                 for s in p.steps if s.mutation == "publishablePublish"}
    assert published == {pid("colorfill-black"): [OS], pid("colorfill-white"): [OS]}  # NZ Trade auto-included
    assert max(i for i, r in enumerate(roots(p)) if r == "publishablePublish") < roots(p).index("productUpdate")
    assert p.lines[-1] == "AU Trade market (au-trade) status: DRAFT — unchanged"


def test_publish_hold_keeps_zero_stock_new_products_draft():
    p = plan_publish(catalogue(), world(), "hold")
    activated = [s.variables["product"]["id"] for s in p.steps if s.mutation == "productUpdate"]
    assert activated == [pid("colorfill-black")]  # stock carry-over gives it 162 + 4; white has none
    assert any("colorfill-white" in line and "held" in line.lower() for line in p.lines)
    assert pid("colorfill-white") not in {s.variables["id"] for s in p.steps if s.mutation == "publishablePublish"}


def test_publish_au_publication_created_only_on_request():
    p = plan_publish(catalogue(), world(), "sold-out")
    assert "publicationCreate" not in roots(p)
    assert any("Australia Trade" in w and "no publication" in w for w in p.warnings)
    p = plan_publish(catalogue(), world(), "sold-out", create_au_publication=True)
    assert roots(p)[0] == "publicationCreate"
    au_published = {s.variables["id"] for s in p.steps if s.mutation == "publishablePublish"
                    and any(not isinstance(x["publicationId"], str) for x in s.variables["input"])}
    assert au_published == {pid("colorfill-black"), pid("topseal-black")}


def test_publish_refuses_a_product_without_an_image():
    w = world()
    w.store.products[4].media_count = 0
    assert any("colorfill-white" in b and "image" in b for b in plan_publish(catalogue(), w, "sold-out").blockers)


# --- retire and redirects ---------------------------------------------------------------

def test_old_colorfill_drafted_only_after_redirects_planned():
    w = world(done=True)
    for p in w.store.products:
        if p.handle in ("colorfill-tube-black", "colorfill-box", "magic-eraser"):
            p.status = "ACTIVE"
    p = plan_retire(w)
    assert not p.blockers
    assert [s.variables["product"] for s in p.steps] == [
        {"id": pid(h), "status": "DRAFT"} for h in ("colorfill-tube-black", "colorfill-box", "magic-eraser")]

    w.redirects_csv = [r for r in w.redirects_csv if r.path != "/products/colorfill-box"]
    assert any("colorfill-box" in b and "redirects.csv" in b for b in plan_retire(w).blockers)


def test_retire_refuses_when_target_not_live():
    p = plan_retire(world())  # colorfill-black still DRAFT
    assert any("colorfill-tube-black" in b and "/products/colorfill-black" in b for b in p.blockers)
    w = world(done=True)
    w.store.products[2].status = "ACTIVE"  # magic-eraser, whose target is /collections/cleaners
    w.collections = {"colorfill"}
    assert any("/collections/cleaners" in b for b in plan_retire(w).blockers)


def test_redirects_check_targets_before_creating():
    p = plan_redirects(world())
    assert any("/products/colorfill-black" in b for b in p.blockers)
    w = world(done=True)
    w.store.redirects = []
    p = plan_redirects(w)
    assert not p.blockers
    assert [s.variables["urlRedirect"]["path"] for s in p.steps] == [
        "/products/colorfill-tube-black", "/products/colorfill-box", "/products/magic-eraser"]


# --- running ----------------------------------------------------------------------------

def test_each_phase_snapshots_before_first_mutation():
    w = world()
    after_publish = world(done=True)
    for p in after_publish.store.products:
        if p.handle in ("colorfill-tube-black", "colorfill-box", "magic-eraser"):
            p.status = "ACTIVE"
    redirects_world = world(done=True)
    redirects_world.store.redirects = []
    plans = [plan_prices(catalogue(), w), plan_stock(w), plan_publish(catalogue(), w, "sold-out"),
             plan_retire(after_publish), plan_redirects(redirects_world)]
    for plan in plans:
        assert plan.steps and not plan.blockers, plan.phase
        rec = Recorder()
        run(plan, rec.gql, rec.snapshot, apply=True)
        assert rec.events[0] == ("snapshot", rec.events[0][1]) and plan.phase in rec.events[0][1]
        assert len(rec.events) == len(plan.steps) + 1 + (plan.completion is not None)
        if plan.completion is not None:  # the completion record comes only after every mutation
            assert rec.events[-1][0] == "snapshot" and rec.events[-1][1].endswith("_done")


def test_dry_run_writes_nothing():
    rec = Recorder()
    run(plan_prices(catalogue(), world()), rec.gql, rec.snapshot, apply=False)
    assert rec.events == []


def test_stops_on_first_error():
    plan = plan_prices(catalogue(), world())
    rec = Recorder(fail_on=2)  # snapshot, first mutation, then the second mutation fails
    with pytest.raises(ShopifyError):
        run(plan, rec.gql, rec.snapshot, apply=True)
    assert [e[0] for e in rec.events] == ["snapshot", "mutation", "mutation"]
    assert len(plan.steps) > 2


@pytest.mark.parametrize("zero_stock", ["sold-out", "hold"])
def test_rerun_after_success_plans_nothing(zero_stock):
    w = world(done=True, zero_stock=zero_stock)
    for plan in (plan_prices(catalogue(), w), plan_stock(w), plan_publish(catalogue(), w, zero_stock),
                 plan_retire(w), plan_redirects(w)):
        assert plan.steps == [], (plan.phase, plan.steps)
        assert not plan.blockers, (plan.phase, plan.blockers)


# --- fix round 1 ------------------------------------------------------------------------

def test_fixed_prices_written_before_store_prices():
    r = roots(plan_prices(catalogue(), world()))
    first_store = r.index("productVariantsBulkUpdate")
    assert all(i < first_store for i, x in enumerate(r)
               if x in ("priceListFixedPricesAdd", "priceListUpdate", "quantityRulesAdd"))
    assert r[-1] == "productVariantsBulkUpdate"


def test_prices_wrong_handle_resolution_is_blocker():
    w = world()
    topseal = w.store.products[5]
    topseal.handle = "topseal-black-old"  # the spec's handle is gone; pick_current falls back to this product
    p = plan_prices(catalogue(), w)
    assert any("TS-1" in b and "topseal-black-old" in b for b in p.blockers)
    priced = {x["variantId"] for s in p.steps for x in s.variables.get("prices", s.variables.get("variants", []))
              if isinstance(x, dict) and "variantId" in x}
    assert vid("topseal-black", "TS-1") not in priced
    with pytest.raises(GoLiveError):
        run(p, Recorder().gql, Recorder().snapshot, apply=True)


def zero_quantities(plan):
    return {q["inventoryItemId"]: (q["quantity"], q["changeFromQuantity"])
            for s in plan.steps if s.mutation == "inventorySetQuantities" for q in s.variables["input"]["quantities"]}


def test_retire_zeroes_carried_sources():
    p = plan_retire(before_retire())
    assert not p.blockers and not p.warnings
    assert zero_quantities(p) == {"item/colorfill-tube-black/CF402": (0, 18), "item/colorfill-box/CB402": (0, 4)}
    assert roots(p) == ["inventorySetQuantities", "productUpdate", "productUpdate", "productUpdate"]
    assert p.before["available"]["item/colorfill-tube-black/CF402"]["available"] == 18


def test_retire_warns_when_source_qty_changed_since_carry():
    w = before_retire()
    w.stock = [replace(v, available=15) if v.handle == "colorfill-tube-black" else v for v in w.stock]
    p = plan_retire(w)
    assert not p.blockers
    warning = next(x for x in p.warnings if "STOCK MOVED SINCE CARRY-OVER" in x)
    assert "colorfill-tube-black CF402 carried 18, now 15" in warning
    assert "colorfill-black CF402-1 (factor 9)" in warning
    assert zero_quantities(p)["item/colorfill-tube-black/CF402"] == (0, 15)  # still zeroed


def test_retire_blocked_without_stock_snapshot():
    w = before_retire()
    w.stock_snapshot = None
    p = plan_retire(w)
    assert any("no stock-phase completion record" in b for b in p.blockers)
    rec = Recorder()
    with pytest.raises(GoLiveError):
        run(p, rec.gql, rec.snapshot, apply=True)
    assert rec.events == []


def test_retire_leaves_untwinned_source_stock():
    p = plan_retire(before_retire())
    assert "item/magic-eraser/ME-1" not in zero_quantities(p)
    assert {"id": pid("magic-eraser"), "status": "DRAFT"} in [s.variables.get("product") for s in p.steps]


def test_retire_ignores_archived():
    w = before_retire()
    w.store.products[1].status = "ARCHIVED"  # colorfill-box
    p = plan_retire(w)
    assert pid("colorfill-box") not in [s.variables.get("product", {}).get("id") for s in p.steps]


def test_retire_blocked_until_redirect_is_on_the_store():
    w = before_retire()
    w.store.redirects = [r for r in w.store.redirects if r.path != "/products/colorfill-box"]
    assert any("colorfill-box" in b and "not on the store" in b for b in plan_retire(w).blockers)


def test_stock_rerun_after_retire_plans_nothing():
    w = world(done=True)  # sources retired (DRAFT, zeroed); targets ACTIVE and selling
    w.stock = [replace(v, available=100) if v.sku == "CF402-1" and v.handle == "colorfill-black" else v
               for v in w.stock]
    p = plan_stock(w)
    assert p.steps == [] and not p.blockers


def test_publish_with_new_au_publication_runs_end_to_end():
    p = plan_publish(catalogue(), world(), "sold-out", create_au_publication=True)
    assert p.before["au_publication"] is None
    new_id = "gid://shopify/Publication/new-au"
    rec = Recorder(responses={"publicationCreate": {"publicationCreate": {"publication": {"id": new_id}}}})
    run(p, rec.gql, rec.snapshot, apply=True)
    assert rec.calls[0][0] == "publicationCreate"
    au_published = {v["id"] for root, v in rec.calls if root == "publishablePublish"
                    and {"publicationId": new_id} in v["input"]}
    assert au_published == {pid("colorfill-black"), pid("topseal-black")}
    assert all(isinstance(x["publicationId"], str) for root, v in rec.calls if root == "publishablePublish"
               for x in v["input"])


# --- fix round 2 ------------------------------------------------------------------------

def stock_steps(plan):
    return [s for s in plan.steps if s.mutation == "inventorySetQuantities"]


def test_inventory_set_quantities_is_idempotent_with_a_stable_key():
    stock, retire = stock_steps(plan_stock(world())), stock_steps(plan_retire(before_retire()))
    assert stock and retire
    for step in stock + retire:
        assert "@idempotent(key: $key)" in step.query and "$key: String!" in step.query
        assert step.variables["key"].startswith("unika-golive-")
    assert [s.variables["key"] for s in stock_steps(plan_stock(world()))] == [s.variables["key"] for s in stock]
    w = world()
    w.stock[0] = replace(w.stock[0], available=17)  # a different batch
    assert stock_steps(plan_stock(w))[0].variables["key"] != stock[0].variables["key"]
    assert retire[0].variables["key"] != stock[0].variables["key"]
    rec = Recorder()
    run(plan_stock(world()), rec.gql, rec.snapshot, apply=True)
    assert [v["key"] for root, v in rec.calls] == [stock[0].variables["key"]]


def test_failed_stock_apply_writes_no_completion_record_and_retire_is_blocked(tmp_path):
    plan = plan_stock(world())
    rec = Recorder(fail_on=1)  # the snapshot, then the inventorySetQuantities call fails
    with pytest.raises(ShopifyError):
        run(plan, rec.gql, rec.snapshot, apply=True)
    assert [n for n, _ in rec.snapshots] == [rec.snapshots[0][0]] and "stock_done" not in rec.snapshots[0][0]

    # on disk: the failed run's before-snapshot alone is not a completion record
    (tmp_path / "20261222T123821Z-apply_golive_stock.json").write_text(json.dumps(plan.before))
    assert latest_stock_snapshot(tmp_path) is None
    w = before_retire()
    w.stock_snapshot = latest_stock_snapshot(tmp_path)
    assert any("no stock-phase completion record" in b for b in plan_retire(w).blockers)

    ok = Recorder()
    run(plan, ok.gql, ok.snapshot, apply=True)
    name, payload = ok.snapshots[-1]
    assert STOCK_DONE in name and payload == {"carried": plan.before["carried"]}
    (tmp_path / f"20261222T130000Z-{STOCK_DONE}.json").write_text(json.dumps(payload))
    assert latest_stock_snapshot(tmp_path) == payload
