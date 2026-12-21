import csv
import re
from dataclasses import replace
from decimal import Decimal

from tools.catalogue.diff import diff
from tools.catalogue.model import Catalogue
from tools.catalogue.report import write_report
from tools.catalogue.store import LiveProduct, LiveVariant, StoreState
from tools.catalogue.tests.test_diff import catalog, live_product, pspec, store_from, vspec
from tools.catalogue.diff import AU_TRADE_CATALOG, NZ_TRADE_CATALOG

D = Decimal


def build(desired, store, warnings=()):
    cat = Catalogue(desired, warnings)
    return cat, store, diff(cat, store)


def run(tmp_path, desired, store, warnings=(), has_image=lambda _h: True):
    cat, store, cs = build(desired, store, warnings)
    path = write_report(cs, tmp_path, catalogue=cat, store=store, has_image=has_image)
    return path, path.read_text(), list(csv.DictReader((tmp_path / "price_report.csv").open()))


def test_sorted_by_abs_change(tmp_path):
    desired = [pspec("a", [vspec("A-1", store="10.00")]), pspec("b", [vspec("B-1", store="10.00")]),
               pspec("c", [vspec("C-1", store="10.00")])]
    store = store_from(desired)
    for p, live in zip(store.products, ("9.00", "12.50", "10.20")):  # +11.1%, -20.0%, -2.0%
        p.variants[0] = replace(p.variants[0], price=D(live))

    path, html, rows = run(tmp_path, desired, store)

    assert path == tmp_path / "price_report.html"
    assert [r["sku"] for r in rows] == ["B-1", "A-1", "C-1"]
    assert rows[0]["store_change_pct"] == "-20.0%"
    assert rows[1]["store_change_pct"] == "+11.1%"
    assert rows[0]["current_store"] == "NZ$12.50" and rows[0]["new_store"] == "NZ$10.00"
    assert html.index("B-1") < html.index("A-1") < html.index("C-1")


def test_flags_from_sheet_shown(tmp_path):
    desired = [pspec("a", [vspec("A-1", store="10.00")])]
    store = store_from(desired)
    store.products[0].variants[0] = replace(store.products[0].variants[0], price=D("9.00"))
    warnings = ["part no 71101122 is on more than one Products row; the first row was used — fix the sheet",
                "Shopify prices row A-1 (a): price drop over 30% — check"]

    _, html, rows = run(tmp_path, desired, store, warnings)

    assert html.count("price drop over 30% — check") >= 2  # warnings section + row flag
    assert rows[0]["flag"] == "price drop over 30% — check"
    assert "71101122" in html


def test_new_products_table_marks_missing_image(tmp_path):
    desired = [pspec("with-pic", [vspec("N-1", au="9.99")], markets=("nz", "nz-trade", "au-trade")),
               pspec("no-pic", [vspec("N-2")], status="DRAFT", markets=())]

    _, html, _ = run(tmp_path, desired, StoreState(catalogs=[catalog(NZ_TRADE_CATALOG, {})]),
                     has_image=lambda h: h == "with-pic")

    new_section = html.split('id="new-products"')[1]
    row = lambda sku: re.search(rf"<tr>(?:(?!</tr>).)*{sku}.*?</tr>", new_section, re.S).group(0)
    assert "Image: yes" in row("N-1") and "AU$9.99" in row("N-1")
    assert "Image: MISSING" in row("N-2") and "DRAFT" in row("N-2")


def test_colorfill_existing_sku_shows_old_and_new_handle_and_redirects(tmp_path):
    desired = [pspec("colorfill-tavira", [vspec("A-1", store="14.00", nz="12.00", au="11.61")],
                     markets=("nz", "nz-trade", "au-trade"), redirect_from=("colorfill-tube-tavira",))]
    old = live_product("colorfill-tube-tavira", [
        LiveVariant(id="gid://shopify/ProductVariant/7", sku="A-1", title="Single",
                    options=("Single",), price=D("13.00"))])
    store = StoreState(products=[old], catalogs=[catalog(NZ_TRADE_CATALOG, {})])

    _, html, rows = run(tmp_path, desired, store)

    [r] = rows
    assert (r["handle"], r["old_handle"]) == ("colorfill-tavira", "colorfill-tube-tavira")
    assert r["store_change_pct"] == "+7.7%"
    assert r["nz_trade"] == "none → NZ$12.00" and r["au_trade"] == "AU$11.61"
    assert "/products/colorfill-tube-tavira" in html and "/products/colorfill-tavira" in html
    assert "Redirects to create: 1" in html


def test_update_products_new_variant_and_status_change_shown(tmp_path):
    desired = [pspec("tavira", [vspec("A-1", store="14.00", au="11.61"),
                                vspec("A-9", store="120.00", nz="100.00", au="99.00", options=("Outer of 9",))],
                     status="ACTIVE", markets=("nz", "nz-trade", "au-trade"))]
    store = store_from(desired)
    live = store.products[0]
    live.variants = [live.variants[0]]  # A-9 not live yet
    live.status = "DRAFT"

    path, html, rows = run(tmp_path, desired, store)

    section = html.split('id="product-updates"')[1].split("<h2")[0]
    assert "A-9" in section and "NZ$120.00" in section and "AU$99.00" in section
    assert "DRAFT → ACTIVE" in section
    kinds = {(r["kind"], r["sku"]): r for r in rows}
    assert kinds[("new variant", "A-9")]["new_store"] == "NZ$120.00"
    assert any(r["kind"] == "product change" and "DRAFT → ACTIVE" in r["note"] for r in rows)
    assert all(r["sku"] != "A-9" or r["kind"] == "new variant" for r in rows)
