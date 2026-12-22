import csv
from decimal import Decimal

import pytest
from PIL import Image

from tools.catalogue.apply_products import (
    AU_LOCATION, NZ_LOCATION, ApplyProductsError, apply, image_sources, load_stock, plan,
    product_set_input, sync_changes,
)
from tools.catalogue.model import ProductSpec, VariantSpec
from tools.catalogue.shopify import ShopifyError
from tools.catalogue.store import LiveLocation, LiveProduct, LiveVariant, StoreState

D = Decimal
NZ_ID = "gid://shopify/Location/1"
AU_ID = "gid://shopify/Location/2"
LOCATIONS = [LiveLocation(id=NZ_ID, name=NZ_LOCATION, is_active=True, country="NZ"),
             LiveLocation(id=AU_ID, name=AU_LOCATION, is_active=True, country="AU")]
LOCATION_IDS = {NZ_LOCATION: NZ_ID, AU_LOCATION: AU_ID}


def vspec(sku, options=("Single",), units=1, multipack_of=None, weight="0.25", price="13.38"):
    return VariantSpec(sku=sku, options=options, store_price=D(price), nz_trade=D("11.65"), au_trade=None,
                       units=units, weight_kg=None if weight is None else D(weight), barcode=None,
                       multipack_of=multipack_of)


def cleaner(handle="unika-easy-shine-floor-cleaner", *, status="ACTIVE"):
    return ProductSpec(
        handle=handle, title="Unika Easy Shine Floor Cleaner", product_type="Cleaner",
        option_names=("Pack",),
        variants=[vspec("71107003-CLEANLAM500P"),
                  vspec("71107003-CLEANLAM500P-24", ("Outer of 24",), 24, "71107003-CLEANLAM500P", "6.0",
                        "180.00")],
        status=status, markets=frozenset({"nz", "nz-trade"}),
        metafields={"ips_part_no": "71107003", "dg": "false"}, template_suffix=None, tags=("Cleaner",),
        redirect_from=(), category_gid="gid://shopify/TaxonomyCategory/hg-10-6-11-1",
        seo_title="Unika Easy Shine Floor Cleaner | Unika NZ", seo_description="Floor cleaner.",
    )


def colour(handle="colorfill-barley-grain"):
    return ProductSpec(
        handle=handle, title="ColorFill – Barley Grain", product_type="ColorFill",
        option_names=("Format", "Pack"),
        variants=[vspec("71101000-CF007", ("Tube 25g", "Single")),
                  vspec("71101000-CF007-9", ("Tube 25g", "Outer of 9"), 9, "71101000-CF007"),
                  vspec("71100729-CB007", ("Boxed kit 25g", "Single")),
                  vspec("71100729-CB007-10", ("Boxed kit 25g", "Outer of 10"), 10, "71100729-CB007")],
        status="ACTIVE", markets=frozenset({"nz", "nz-trade"}), metafields={"ips_part_no": "71101000, 71100729"},
        template_suffix="colorfill", tags=("ColorFill",), redirect_from=(),
        category_gid="gid://shopify/TaxonomyCategory/ha-1-8", seo_title="t", seo_description="d",
    )


def live(handle, skus, *, status="ACTIVE", pid=None):
    return LiveProduct(id=pid or f"gid://shopify/Product/{handle}", handle=handle, title=handle, status=status,
                       template_suffix=None, option_names=("Title",), media_count=1,
                       variants=[LiveVariant(id=f"gid://shopify/ProductVariant/{handle}-{s}", sku=s, title=s,
                                             options=(s,), price=D("1.00")) for s in skus])


class FakeShopify:
    """Records every call; answers productSet with the variant ids of the input."""

    def __init__(self, *, bundle_error=None, live_data=None):
        self.calls = []
        self.bundle_error = bundle_error
        self.live_data = live_data or {}

    def __call__(self, query, variables=None, *, mutation=False):
        self.calls.append((query, variables, mutation))
        if "productSet(" in query:
            inp = variables["input"]
            return {"productSet": {"product": {
                "id": f"gid://shopify/Product/{inp['handle']}", "handle": inp["handle"], "status": inp["status"],
                "variants": {"nodes": [{"id": f"gid://shopify/ProductVariant/{v['sku']}", "sku": v["sku"]}
                                       for v in inp["variants"]]}}}}
        if "productVariantRelationshipBulkUpdate(" in query:
            if self.bundle_error:
                raise ShopifyError(self.bundle_error, [{"code": "UNSUPPORTED_MULTIPACK_RELATIONSHIP"}])
            return {"productVariantRelationshipBulkUpdate": {"parentProductVariants": []}}
        if "stagedUploadsCreate(" in query:
            return {"stagedUploadsCreate": {"stagedTargets": [
                {"url": "https://upload.example", "resourceUrl": f"https://staged.example/{i['filename']}",
                 "parameters": []} for i in variables["input"]]}}
        if "productByIdentifier(" in query:
            return {"productByIdentifier": self.live_data[variables["handle"]]}
        return {}

    def named(self, fragment):
        return [(q, v) for q, v, _m in self.calls if fragment in q]


def run(store_products, catalogue, gql=None, tmp_path=None, **kw):
    gql = gql or FakeShopify()
    store = StoreState(products=store_products, locations=LOCATIONS)
    p = plan(catalogue, store)
    apply(p, gql, locations=LOCATION_IDS, stock=kw.get("stock", {}), image_rows=kw.get("image_rows", []),
          pending_path=(tmp_path or kw["pending"]) / "multipacks_pending.csv", upload=lambda t, path: None,
          prepared_dir=(tmp_path or kw["pending"]) / "prepared")
    return gql, p


# --- the four tests from the brief -------------------------------------------------------

def test_creates_as_draft_even_when_spec_active(tmp_path):
    gql, _ = run([], [cleaner(status="ACTIVE")], tmp_path=tmp_path)
    [(_q, variables)] = gql.named("productSet(")
    assert variables["input"]["status"] == "DRAFT"


def test_rerun_uses_productset_by_handle_no_duplicate(tmp_path):
    gql, _ = run([], [cleaner()], tmp_path=tmp_path)
    [(_q, variables)] = gql.named("productSet(")
    assert variables["identifier"] == {"handle": "unika-easy-shine-floor-cleaner"}
    assert variables["input"]["handle"] == "unika-easy-shine-floor-cleaner"

    after = [live("unika-easy-shine-floor-cleaner", ["71107003-CLEANLAM500P", "71107003-CLEANLAM500P-24"],
                  status="DRAFT")]
    p = plan([cleaner()], StoreState(products=after, locations=LOCATIONS))
    assert p.creates == []


def test_outer_with_multipack_of_creates_bundle_component_qty_equals_pack(tmp_path):
    gql, _ = run([], [cleaner()], tmp_path=tmp_path)
    [(_q, variables)] = gql.named("productVariantRelationshipBulkUpdate(")
    assert variables["input"] == [{
        "parentProductVariantId": "gid://shopify/ProductVariant/71107003-CLEANLAM500P-24",
        "priceInput": {"calculation": "FIXED", "price": "180.00"},  # not 24 x the single's price
        "productVariantRelationshipsToCreate": [
            {"id": "gid://shopify/ProductVariant/71107003-CLEANLAM500P", "quantity": 24}],
    }]
    assert not (tmp_path / "multipacks_pending.csv").exists()


def test_stock_csv_sets_quantity_else_zero(tmp_path):
    stock_csv = tmp_path / "stock.csv"
    stock_csv.write_text("sku,location,qty\n71107003-CLEANLAM500P,Maungaturoto Warehouse,48\n")
    stock = load_stock(stock_csv, LOCATIONS)
    inp = product_set_input(cleaner(), LOCATION_IDS, stock)
    single, outer = inp["variants"]
    assert single["inventoryQuantities"] == [
        {"locationId": NZ_ID, "name": "available", "quantity": 48},
        {"locationId": AU_ID, "name": "available", "quantity": 0}]
    assert outer["inventoryQuantities"] == [
        {"locationId": NZ_ID, "name": "available", "quantity": 0},
        {"locationId": AU_ID, "name": "available", "quantity": 0}]
    for v in (single, outer):
        assert v["inventoryPolicy"] == "DENY"
        assert v["inventoryItem"]["tracked"] is True
    assert load_stock(tmp_path / "absent.csv", LOCATIONS) == {}


# --- controller rulings ------------------------------------------------------------------

def test_rerun_creates_nothing_when_new_product_skus_also_live_on_old_products(tmp_path):
    """ColorFill colour products reuse SKUs of the old tube/box products: both stay live."""
    old_tube = live("colorfill-tube-barley-grain", ["71101000-CF007-9"])
    old_box = live("colorfill-box", ["71100729-CB007"])
    gql, first = run([old_tube, old_box], [colour()], tmp_path=tmp_path)
    assert [s.handle for s in first.creates] == ["colorfill-barley-grain"]
    assert len(gql.named("productSet(")) == 1

    created = live("colorfill-barley-grain", [v.sku for v in colour().variants], status="DRAFT")
    gql2 = FakeShopify(live_data={"colorfill-barley-grain": in_shape(colour(), created.id)})
    _, second = run([old_tube, old_box, created], [colour()], gql2, tmp_path=tmp_path)
    assert second.creates == []
    assert [s.handle for s, _ in second.syncs] == ["colorfill-barley-grain"]  # never the old products
    assert [m for _q, _v, m in gql2.calls if m] == []  # no writes at all


def in_shape(spec, pid):
    """Live data for a product whose data fields already match its spec."""
    return {"id": pid, "handle": spec.handle, "status": "DRAFT", "vendor": spec.vendor,
            "productType": spec.product_type, "category": {"id": spec.category_gid}, "tags": list(spec.tags),
            "seo": {"title": spec.seo_title, "description": spec.seo_description},
            "metafields": {"nodes": [{"key": k, "type": "single_line_text_field", "value": v}
                                     for k, v in spec.metafields.items()]},
            "variants": {"nodes": [{"id": f"gid://shopify/ProductVariant/{v.sku}", "sku": v.sku, "price": "1.00",
                                    "inventoryItem": {"measurement": {"weight": {
                                        "value": float(v.weight_kg), "unit": "KILOGRAMS"}}}}
                                   for v in spec.variants]}}


def test_old_colorfill_and_magic_eraser_are_never_synced():
    store = StoreState(products=[live("colorfill-tube-barley-grain", ["X"]), live("magic-eraser", ["M"]),
                                 live("drainer-jig", ["J"])], locations=LOCATIONS)
    specs = [cleaner("magic-eraser"), cleaner("drainer-jig"), cleaner("colorfill-tube-barley-grain")]
    assert [s.handle for s, _ in plan(specs, store).syncs] == ["drainer-jig"]


def test_colorfill_product_bundles_each_outer_with_its_own_single(tmp_path):
    gql, _ = run([], [colour()], tmp_path=tmp_path)
    [(_q, variables)] = gql.named("productVariantRelationshipBulkUpdate(")
    pairs = {(i["parentProductVariantId"].rsplit("/", 1)[1], c["id"].rsplit("/", 1)[1], c["quantity"])
             for i in variables["input"] for c in i["productVariantRelationshipsToCreate"]}
    assert pairs == {("71101000-CF007-9", "71101000-CF007", 9), ("71100729-CB007-10", "71100729-CB007", 10)}


def test_rejected_multipack_is_written_to_pending_and_run_continues(tmp_path):
    gql = FakeShopify(bundle_error="Multipack bundles are not supported.")
    run([], [cleaner(), cleaner("second-cleaner")], gql, tmp_path=tmp_path)
    assert len(gql.named("productSet(")) == 2
    rows = list(csv.DictReader((tmp_path / "multipacks_pending.csv").open()))
    assert [(r["handle"], r["outer_sku"], r["single_sku"], r["qty"]) for r in rows] == [
        ("unika-easy-shine-floor-cleaner", "71107003-CLEANLAM500P-24", "71107003-CLEANLAM500P", "24"),
        ("second-cleaner", "71107003-CLEANLAM500P-24", "71107003-CLEANLAM500P", "24")]
    assert "not supported" in rows[0]["reason"]


def test_product_set_carries_data_fields_weights_and_no_ids():
    inp = product_set_input(cleaner(), LOCATION_IDS, {})
    assert inp["vendor"] == "Unika" and inp["productType"] == "Cleaner"
    assert inp["category"] == "gid://shopify/TaxonomyCategory/hg-10-6-11-1"
    assert inp["tags"] == ["Cleaner"]
    assert inp["seo"] == {"title": "Unika Easy Shine Floor Cleaner | Unika NZ", "description": "Floor cleaner."}
    assert {"namespace": "unika", "key": "ips_part_no", "type": "single_line_text_field",
            "value": "71107003"} in inp["metafields"]
    assert inp["productOptions"] == [{"name": "Pack", "position": 1,
                                      "values": [{"name": "Single"}, {"name": "Outer of 24"}]}]
    single, outer = inp["variants"]
    assert single["sku"] == "71107003-CLEANLAM500P" and single["price"] == "13.38"
    assert single["optionValues"] == [{"optionName": "Pack", "name": "Single"}]
    assert outer["inventoryItem"]["measurement"] == {"weight": {"value": 6.0, "unit": "KILOGRAMS"}}
    assert "id" not in single and "templateSuffix" not in inp


def test_missing_location_raises():
    with pytest.raises(ApplyProductsError, match="Australia Warehouse"):
        plan([cleaner()], StoreState(products=[], locations=LOCATIONS[:1]))


def test_stock_row_for_unknown_location_raises(tmp_path):
    stock_csv = tmp_path / "stock.csv"
    stock_csv.write_text("sku,location,qty\nX,Somewhere Else,3\n")
    with pytest.raises(ApplyProductsError, match="Somewhere Else"):
        load_stock(stock_csv, LOCATIONS)


# --- existing products: data fields only -------------------------------------------------

LIVE_JIG = {
    "id": "gid://shopify/Product/9", "handle": "drainer-jig", "status": "ACTIVE", "vendor": "Unika",
    "productType": "", "category": {"id": "gid://shopify/TaxonomyCategory/ha-14-18-2"}, "tags": ["Jigs"],
    "seo": {"title": None, "description": None}, "metafields": {"nodes": []},
    "variants": {"nodes": [{"id": "gid://shopify/ProductVariant/91", "sku": "J1", "price": "310.70",
                            "inventoryItem": {"measurement": {"weight": {"value": 4700.0, "unit": "GRAMS"}}}},
                           {"id": "gid://shopify/ProductVariant/92", "sku": "J6", "price": "1800.00",
                            "inventoryItem": {"measurement": {"weight": {"value": 20.0, "unit": "KILOGRAMS"}}}}]},
}


def jig_spec():
    spec = cleaner("drainer-jig")
    spec.product_type, spec.tags = "Jigs", ("Jigs",)
    spec.variants = [vspec("J1", weight="4.7", price="999"), vspec("J6", ("Outer",), 6, "J1", "28.2", "1")]
    return spec


def test_sync_changes_only_differing_data_fields():
    ch = sync_changes(jig_spec(), LIVE_JIG)
    assert ch.product == {
        "id": "gid://shopify/Product/9", "productType": "Jigs",
        "seo": {"title": "Unika Easy Shine Floor Cleaner | Unika NZ", "description": "Floor cleaner."},
        "metafields": [
            {"namespace": "unika", "key": "ips_part_no", "type": "single_line_text_field", "value": "71107003"},
            {"namespace": "unika", "key": "dg", "type": "single_line_text_field", "value": "false"}],
    }
    assert ch.tags == []  # "Jigs" already there
    assert ch.weights == [{"id": "gid://shopify/ProductVariant/92",
                           "inventoryItem": {"measurement": {"weight": {"value": 28.2, "unit": "KILOGRAMS"}}}}]


def test_sync_never_sends_price_status_sku_options_or_media(tmp_path):
    store = [live("drainer-jig", ["J1", "J6"], pid="gid://shopify/Product/9")]
    gql = FakeShopify(live_data={"drainer-jig": LIVE_JIG})
    run(store, [jig_spec()], gql, tmp_path=tmp_path)
    assert gql.named("productSet(") == [] and gql.named("productVariantRelationshipBulkUpdate(") == []
    sent = [v for _q, v, m in gql.calls if m]
    assert sent, "expected sync mutations"
    text = repr(sent)
    for forbidden in ("price", "status", "'sku'", "optionValues", "productOptions", "files", "media",
                      "inventoryQuantities", "inventoryPolicy", "tracked"):
        assert forbidden not in text, forbidden


def test_sync_sets_category_only_when_missing_or_broader():
    spec = jig_spec()  # wants hg-10-6-11-1
    for live_cat, sent in ((None, True), ("hg-10-6", True), ("hg-10-6-11-1", False), ("ha-14-18-2", False),
                           ("hg-10-6-11-9-1", False)):
        live_now = {**LIVE_JIG, "category": live_cat and {"id": f"gid://shopify/TaxonomyCategory/{live_cat}"}}
        assert ("category" in sync_changes(spec, live_now).product) is sent, live_cat


def test_sync_of_product_already_in_shape_sends_nothing():
    spec = jig_spec()
    live_now = {**LIVE_JIG, "productType": "Jigs", "category": {"id": spec.category_gid},
                "seo": {"title": spec.seo_title, "description": spec.seo_description},
                "metafields": {"nodes": [{"key": k, "type": "single_line_text_field", "value": v}
                                         for k, v in spec.metafields.items()]},
                "variants": {"nodes": [{**LIVE_JIG["variants"]["nodes"][0]},
                                       {**LIVE_JIG["variants"]["nodes"][1], "inventoryItem": {"measurement": {
                                           "weight": {"value": 28.2, "unit": "KILOGRAMS"}}}}]}}
    assert sync_changes(spec, live_now).is_empty()


# --- media ----------------------------------------------------------------------------------

def test_images_uploaded_in_map_order_with_alt_text(tmp_path):
    drive, swatches = tmp_path / "drive", tmp_path / "swatches"
    drive.mkdir(), swatches.mkdir()
    Image.new("RGB", (10, 10), "red").save(drive / "abc.png")
    Image.new("RGB", (10, 10), "blue").save(swatches / "unika-easy-shine-floor-cleaner.png")
    rows = [{"handle": "unika-easy-shine-floor-cleaner", "drive_file_id": "generated", "position": "2",
             "alt": "Swatch"},
            {"handle": "unika-easy-shine-floor-cleaner", "drive_file_id": "abc", "position": "1",
             "alt": "Bottle"},
            {"handle": "other", "drive_file_id": "abc", "position": "1", "alt": "Other"}]
    sources = image_sources(cleaner(), rows, drive_dir=drive, swatch_dir=swatches)
    assert [(p.name, alt) for p, alt in sources] == [("abc.png", "Bottle"),
                                                    ("unika-easy-shine-floor-cleaner.png", "Swatch")]

    gql = FakeShopify()
    store = StoreState(products=[], locations=LOCATIONS)
    uploaded = []
    apply(plan([cleaner()], store), gql, locations=LOCATION_IDS, stock={}, image_rows=rows,
          pending_path=tmp_path / "p.csv", upload=lambda target, path: uploaded.append(path),
          prepared_dir=tmp_path / "prepared", drive_dir=drive, swatch_dir=swatches)
    assert [p.suffix for p in uploaded] == [".jpg", ".jpg"]
    [(_q, staged)] = gql.named("stagedUploadsCreate(")
    assert all(i["mimeType"] == "image/jpeg" and i["httpMethod"] == "POST" for i in staged["input"])
    [(_q, variables)] = gql.named("productSet(")
    assert [(f["alt"], f["contentType"]) for f in variables["input"]["files"]] == [("Bottle", "IMAGE"),
                                                                                 ("Swatch", "IMAGE")]
    assert variables["input"]["files"][0]["originalSource"].startswith("https://staged.example/")


def test_missing_drive_file_raises(tmp_path):
    rows = [{"handle": "unika-easy-shine-floor-cleaner", "drive_file_id": "nope", "position": "1", "alt": "a"}]
    with pytest.raises(ApplyProductsError, match="nope"):
        image_sources(cleaner(), rows, drive_dir=tmp_path, swatch_dir=tmp_path)
