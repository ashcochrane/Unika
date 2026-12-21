import os
from pathlib import Path

import pytest

from tools.catalogue.colorfill import colour_key, colour_products
from tools.catalogue.pricelist import load_pricelist
from tools.catalogue.tests.builders import box, pricelist, row, tube


def by_handle(specs):
    return {p.handle: p for p in specs}


def test_colour_key_is_the_code_number():
    assert colour_key("CB319") == "319"
    assert colour_key("CF319") == "319"


def test_pairs_box_and_tube_by_code_number():
    pl = pricelist([tube("319", "71101298", "STARDUST"), box("319", "71100933", "B&Q STARDUST")])
    [p] = colour_products(pl)
    assert p.option_names == ("Format", "Pack")
    assert [v.options for v in p.variants] == [
        ("Tube 25g", "Single"), ("Tube 25g", "Outer of 9"),
        ("Boxed kit 25g", "Single"), ("Boxed kit 25g", "Outer of 10"),
    ]
    assert p.template_suffix == "colorfill"
    assert p.product_type == "ColorFill"


def test_same_name_different_code_stays_separate():
    pl = pricelist([
        tube("086", "71101129", "STARDUST"), box("086", "71100813", "STARDUST"),
        tube("319", "71101298", "STARDUST"), box("319", "71100933", "B&Q STARDUST"),
    ])
    specs = by_handle(colour_products(pl))
    assert set(specs) == {"colorfill-stardust", "colorfill-b-q-stardust"}
    assert specs["colorfill-b-q-stardust"].title == "ColorFill – B&Q Stardust"
    assert specs["colorfill-stardust"].title == "ColorFill – Stardust"


def test_colour_with_one_format_has_one_format():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN")])
    [p] = colour_products(pl)
    assert p.handle == "colorfill-barley-grain"
    assert [v.options for v in p.variants] == [("Tube 25g", "Single"), ("Tube 25g", "Outer of 9")]


def test_old_tube_handle_and_copy_handles_redirect():
    # Live store: the "-copy" products are not duplicates of their namesakes — each is the only
    # tube of another colour (grey-vellum-copy sells CF124 White Grey Marble). Redirects follow the SKU.
    pl = pricelist(
        [tube("050", "71101073", "GREY VELLUM"), box("050", "71100776", "GREY VELLUM"),
         tube("124", "71101177", "WHITE/GREY MARBLE"), box("124", "71100849", "WHITE/GREY MARBLE")],
        [row("colorfill-tube-grey-vellum", "ColorFill Tube - Grey Vellum (9-Pack)", "25 Grams",
             "71101073-CF050", "71101073", 9, "104.8681688", "104.8681688"),
         row("colorfill-tube-grey-vellum-copy", "ColorFill Tube - White Grey Marble (9-Pack)", "25 Grams",
             "71101177-CF124", "71101177", 9, "104.8681688", "104.8681688")],
    )
    specs = by_handle(colour_products(pl))
    assert specs["colorfill-grey-vellum"].redirect_from == ("colorfill-tube-grey-vellum",)
    assert specs["colorfill-white-grey-marble"].redirect_from == ("colorfill-tube-grey-vellum-copy",)
    assert specs["colorfill-white-grey-marble"].title == "ColorFill – White Grey Marble"


def test_existing_colour_keeps_its_storefront_name():
    # The sheet says "WALNUT BB"; customers know it as Walnut (live tube title).
    pl = pricelist(
        [tube("411", "71101347", "WALNUT BB"), box("411", "71100968", "WALNUT BB")],
        [row("colorfill-tube-white-grey-marble-copy", "ColorFill Tube - Walnut (9-Pack)", "25 Grams",
             "71101347-CF411", "71101347", 9, "104.8681688", "104.8681688")],
    )
    [p] = colour_products(pl)
    assert (p.handle, p.title) == ("colorfill-walnut", "ColorFill – Walnut")
    assert p.redirect_from == ("colorfill-tube-white-grey-marble-copy",)


def test_existing_skus_kept_and_new_ones_suffixed_by_units():
    pl = pricelist(
        [tube("402", "71101338", "BLACK"), box("402", "71100961", "BLACK")],
        [row("colorfill-tube-black", "ColorFill Tube - Black (9-Pack)", "25 Grams",
             "71101338-CF402", "71101338", 9, "104.8681688", "104.8681688"),
         row("colorfill-box", "ColorFill Box", "Black-CB402", "71100961-CB402", "71100961", 1,
             "17.345585", "15.107445")],
    )
    [p] = colour_products(pl)
    assert [(v.sku, v.units, v.multipack_of) for v in p.variants] == [
        ("71101338-CF402-1", 1, None),
        ("71101338-CF402", 9, "71101338-CF402-1"),
        ("71100961-CB402", 1, None),
        ("71100961-CB402-10", 10, "71100961-CB402"),
    ]


def test_new_colour_skus_follow_part_code_pack():
    pl = pricelist([tube("007", "71101000", "BARLEY GRAIN"), box("007", "71100729", "BARLEY GRAIN")])
    [p] = colour_products(pl)
    assert [v.sku for v in p.variants] == [
        "71101000-CF007", "71101000-CF007-9", "71100729-CB007", "71100729-CB007-10"]


@pytest.mark.skipif(not os.environ.get("UNIKA_PRICELIST"), reason="UNIKA_PRICELIST not set")
def test_41_colour_products_from_real_file():
    pl = load_pricelist(Path(os.environ["UNIKA_PRICELIST"]))
    specs = colour_products(pl)
    assert len(specs) == 41
    assert len({p.handle for p in specs}) == 41
    assert all(len(p.variants) == 4 for p in specs)
    redirects = [h for p in specs for h in p.redirect_from]
    assert len(redirects) == 22 and len(set(redirects)) == 22
    assert "colorfill-tube-grey-vellum-copy" in redirects
    assert "colorfill-tube-white-grey-marble-copy" in redirects
