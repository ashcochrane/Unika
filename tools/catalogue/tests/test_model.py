import os
from collections import Counter
from decimal import Decimal
from pathlib import Path

import pytest

from tools.catalogue.model import CATEGORY_TAXONOMY, build_catalogue
from tools.catalogue.pricelist import load_pricelist
from tools.catalogue.tests.builders import box, pricelist, row, sku, tube

D = Decimal
ALWAYS = lambda _handle: True  # noqa: E731


def by_handle(specs):
    return {p.handle: p for p in specs}


def variant(specs, sku_):
    return next(v for p in specs for v in p.variants if v.sku == sku_)


def topseal(part_no="71105104", code="TS290104", name="ANTHRACITE", **kw):
    kw = {"dg": False, "unit_size": "290ML", "pack_qty": 12,
          "wholesale_nzd_unit": D("25.83533813"), "wholesale_nzd_outer": D("310.0240575"),
          "retail_nzd_unit": D("29.66279563"), "au_trade_aud_unit": D("25.73199677"),
          "status_au": "Active", "outer_weight_kg": D("6.2"), **kw}
    return sku(part_no, code, "TOPSEAL", f"{name} 290ML", **kw)


TOPSEAL_ROWS = [
    row("topseal-cartridge-anthracite", "TopSeal Cartridge - Anthracite", "290ML / 1",
        "71105104-TS290104-1", "71105104", 1, "29.66279563", "25.83533813", "25.73199677", status_au="Active"),
    row("topseal-cartridge-anthracite", "TopSeal Cartridge - Anthracite", "290ML / 12",
        "71105104-TS290104-12", "71105104", 12, "310.0240575", "310.0240575", "308.7839613", status_au="Active"),
]


def test_existing_variant_uses_sheet_prices_verbatim():
    pl = pricelist(
        [box("402", "71100961", "BLACK")],
        [row("colorfill-box", "ColorFill Box", "Black-CB402", "71100961-CB402", "71100961", 1,
             "17.345585", "15.107445")],
    )
    v = variant(build_catalogue(pl, ALWAYS), "71100961-CB402")
    assert (v.store_price, v.nz_trade, v.au_trade) == (D("17.35"), D("15.11"), None)


def test_new_single_and_outer_prices():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN")])
    specs = build_catalogue(pl, ALWAYS)
    single, outer = variant(specs, "71101000-CF007"), variant(specs, "71101000-CF007-9")
    assert (single.store_price, single.nz_trade) == (D("13.38"), D("11.65"))
    # Outer store price is the sheet's wholesale outer; NZ trade is units × wholesale unit.
    assert (outer.store_price, outer.nz_trade) == (D("104.87"), D("104.87"))


def test_on_hold_is_draft():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN", status_nz="On hold")])
    [p] = build_catalogue(pl, ALWAYS)
    assert p.status == "DRAFT"
    assert p.markets == frozenset()


def test_no_image_is_draft():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN")])
    seen = []
    [p] = build_catalogue(pl, lambda h: seen.append(h) or False)
    assert p.status == "DRAFT"
    assert seen == ["colorfill-barley-grain"]
    assert p.markets == frozenset({"nz", "nz-trade"})


def test_active_with_image_is_active():
    [p] = build_catalogue(pricelist([tube("007", "71101000", "BARLEY GRAIN")]), ALWAYS)
    assert p.status == "ACTIVE"


def test_au_active_adds_au_market():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN", status_au="Active")])
    [p] = build_catalogue(pl, ALWAYS)
    assert p.markets == frozenset({"nz", "nz-trade", "au-trade"})
    assert [v.au_trade for v in p.variants] == [D("11.61"), D("104.45")]


def test_au_on_hold_has_no_au_price():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN")])
    [p] = build_catalogue(pl, ALWAYS)
    assert "au-trade" not in p.markets
    assert all(v.au_trade is None for v in p.variants)


def test_outer_is_multipack_of_single():
    pl = pricelist([topseal(), topseal("71105094", "TS290101", "GRAPHITE ICE")], TOPSEAL_ROWS)
    specs = build_catalogue(pl, ALWAYS)
    assert variant(specs, "71105104-TS290104-12").multipack_of == "71105104-TS290104-1"
    assert variant(specs, "71105104-TS290104-1").multipack_of is None
    assert variant(specs, "71105094-TS290101-12").multipack_of == "71105094-TS290101"


def test_weights():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN"), box("007", "71100729", "BARLEY GRAIN")])
    [p] = build_catalogue(pl, ALWAYS)
    assert [v.weight_kg for v in p.variants] == [D("0.040"), D("0.362"), D("0.060"), D("0.6")]


def test_pack_of_one_is_a_single_plain_variant():
    jig = sku("71102967", "JIGN277P", "JIGG", "Universal WORKTOP JiG", pack_qty=1, unit_size="Each",
              outer_weight_kg=D("5.0"))
    [p] = build_catalogue(pricelist([jig]), ALWAYS)
    [v] = p.variants
    assert (p.option_names, v.options, v.sku, v.multipack_of) == (
        ("Title",), ("Default Title",), "71102967-JIGN277P", None)


def test_existing_product_keeps_handle_title_template_and_skus():
    pl = pricelist([topseal()], TOPSEAL_ROWS)
    [p] = build_catalogue(pl, ALWAYS)
    assert (p.handle, p.title, p.template_suffix) == (
        "topseal-cartridge-anthracite", "TopSeal Cartridge - Anthracite", "topseal")
    assert p.option_names == ("Size", "Quantity")
    assert [(v.sku, v.options) for v in p.variants] == [
        ("71105104-TS290104-1", ("290ML", "1")), ("71105104-TS290104-12", ("290ML", "12"))]
    assert p.redirect_from == ()


def test_new_topseal_colour_is_added_like_its_siblings():
    pl = pricelist([topseal("71105094", "TS290101", "GRAPHITE ICE")])
    [p] = build_catalogue(pl, ALWAYS)
    assert (p.handle, p.title, p.template_suffix) == (
        "topseal-cartridge-graphite-ice", "TopSeal Cartridge - Graphite Ice", "topseal")
    assert [v.options for v in p.variants] == [("290ML", "1"), ("290ML", "12")]


def test_new_product_title_handle_and_pack_options():
    cj = sku("71101618", "CJ20001BOX", "COLORJOINT", "WEISS", unit_size="20G", pack_qty=50)
    [p] = build_catalogue(pricelist([cj]), ALWAYS)
    assert (p.handle, p.title) == ("colorjoint-weiss", "ColorJoint – Weiss")
    assert p.option_names == ("Pack",)
    assert [(v.sku, v.options) for v in p.variants] == [
        ("71101618-CJ20001BOX", ("Single",)), ("71101618-CJ20001BOX-50", ("Outer of 50",))]


def test_accented_names_slug_to_ascii():
    cj = sku("71101631", "CJ20002BOX", "COLORJOINT", "CRÈME", unit_size="20G", pack_qty=50)
    [p] = build_catalogue(pricelist([cj]), ALWAYS)
    assert (p.handle, p.title) == ("colorjoint-creme", "ColorJoint – Crème")


def test_metafields_seo_and_category():
    [p] = build_catalogue(pricelist([tube("007", "71101000", "BARLEY GRAIN")]), ALWAYS,
                          laminate_matches={"007": ["Formica Barley", "Laminex Grain", "Third"]})
    assert p.metafields == {
        "ips_part_no": "71101000", "supplier_code": "CF007", "pack_qty": "9", "unit_size": "25G",
        "dg": "true", "outer_dims_cm": "12.5×6×6",
    }
    assert p.seo_title == "ColorFill – Barley Grain | Unika NZ"
    assert "colour-matched for Formica Barley and Laminex Grain" in p.seo_description
    assert "Third" not in p.seo_description
    assert len(p.seo_description) <= 155
    assert p.category_gid == CATEGORY_TAXONOMY["COLORFILL"]
    assert p.vendor == "Unika"


def test_seo_title_is_capped_at_60():
    long = sku("71100001", "X1", "CLEANER", "HPL SUPER MATTE LAMINATE CLEANER WITH A VERY LONG NAME - 500ml",
               dg=False)
    [p] = build_catalogue(pricelist([long]), ALWAYS)
    assert len(p.seo_title) <= 60 and p.seo_title.endswith(" | Unika NZ")


def test_duplicate_part_nos_are_warnings():
    pl = pricelist([tube("081", "71101122", "SOFT WHITE")], dupes=["71101122"])
    cat = build_catalogue(pl, ALWAYS)
    assert any("71101122" in w for w in cat.warnings)


def test_sheet_flags_are_warnings_and_skus_never_renamed():
    mb = sku("71103435", "MBNEW", "MITREBOND", "Small Pack", pack_qty=50, dg=True)
    pl = pricelist([mb], [
        row("mb-adhesive-50g-and-activator-200ml", "MitreBond  Adhesive 50g and Activator 200ml", "1",
            "71103435-MBNEW-1", "71103435", 1, "21.87", "12.25"),
        row("mb-adhesive-50g-and-activator-200ml", "MitreBond  Adhesive 50g and Activator 200ml", "24",
            "7110345-MBNEW-24", "71103435", 24, "294.00588", "294.00588", flag="SKU is missing digits"),
    ])
    cat = build_catalogue(pl, ALWAYS)
    assert [v.sku for v in cat[0].variants] == ["71103435-MBNEW-1", "7110345-MBNEW-24"]
    assert any("7110345-MBNEW-24" in w and "missing digits" in w for w in cat.warnings)


def test_every_sheet_category_has_a_real_taxonomy_gid():
    assert all(g.startswith("gid://shopify/TaxonomyCategory/") for g in CATEGORY_TAXONOMY.values())


@pytest.mark.skipif(not os.environ.get("UNIKA_PRICELIST"), reason="UNIKA_PRICELIST not set")
def test_real_file_builds_a_consistent_catalogue():
    pl = load_pricelist(Path(os.environ["UNIKA_PRICELIST"]))
    assert {s.category for s in pl.skus.values()} <= set(CATEGORY_TAXONOMY)
    cat = build_catalogue(pl, ALWAYS)
    skus = Counter(v.sku for p in cat for v in p.variants)
    assert [s for s, n in skus.items() if n > 1] == []
    assert len({p.handle for p in cat}) == len(cat)
    # Every existing variant on the Shopify prices tab is in the catalogue under its own SKU.
    assert {r.sku for r in pl.shopify_rows} <= set(skus)
    assert by_handle(cat)["magic-eraser"].status == "DRAFT"
    assert any("71101122" in w for w in cat.warnings)
    assert all(len(p.seo_title) <= 60 and len(p.seo_description) <= 155 for p in cat)
