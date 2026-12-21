import csv

import pytest

from tools.catalogue.apply_redirects import RedirectError, to_create, wanted, write_staged
from tools.catalogue.store import Redirect
from tools.catalogue.tests.test_diff import pspec, vspec


def catalogue():
    return [pspec("colorfill-white", [vspec("A")], redirect_from=("colorfill-tube-white", "colorfill-tube-white-copy")),
            pspec("mitrebond", [vspec("B")])]


def test_wanted_has_spec_redirects_plus_fixed_ones():
    assert wanted(catalogue()) == [
        Redirect("/products/colorfill-tube-white", "/products/colorfill-white"),
        Redirect("/products/colorfill-tube-white-copy", "/products/colorfill-white"),
        Redirect("/products/magic-eraser", "/collections/cleaners"),
        Redirect("/products/colorfill-box", "/collections/colorfill"),
    ]


def test_same_path_two_targets_raises():
    cat = catalogue() + [pspec("colorfill-snow", [vspec("C")], redirect_from=("colorfill-tube-white",))]
    with pytest.raises(RedirectError, match="colorfill-tube-white"):
        wanted(cat)


def test_to_create_skips_existing_and_refuses_conflicts():
    want = wanted(catalogue())
    existing = [Redirect("/products/magic-eraser", "/collections/cleaners", id="gid://shopify/UrlRedirect/1")]
    assert Redirect("/products/magic-eraser", "/collections/cleaners") not in to_create(want, existing)
    assert len(to_create(want, existing)) == 3
    with pytest.raises(RedirectError, match="magic-eraser"):
        to_create(want, [Redirect("/products/magic-eraser", "/collections/all")])


def test_write_staged(tmp_path):
    path = write_staged(wanted(catalogue()), tmp_path / "redirects.csv")
    rows = list(csv.DictReader(path.open()))
    assert rows[0] == {"path": "/products/colorfill-tube-white", "target": "/products/colorfill-white"}
    assert len(rows) == 4
