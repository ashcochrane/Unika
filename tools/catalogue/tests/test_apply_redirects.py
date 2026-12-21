import re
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


def fake_store(existing, created, snapshots):
    def gql(query, variables=None, *, mutation=False):
        if mutation:
            created.append(variables["urlRedirect"])
            return {}
        return {"urlRedirects": {"pageInfo": {"hasNextPage": False, "endCursor": None},
                                 "nodes": [{"id": r.id, "path": r.path, "target": r.target} for r in existing]}}

    def snapshot(name, payload):
        snapshots.append((name, payload))
    return gql, snapshot


def test_apply_snapshots_existing_redirects_before_creating():
    from tools.catalogue.apply_redirects import apply_missing
    existing = [Redirect("/products/old", "/products/new", id="gid://shopify/UrlRedirect/1")]
    created, snapshots = [], []
    gql, snap = fake_store(existing, created, snapshots)

    def tracking_gql(query, variables=None, *, mutation=False):
        if mutation:
            assert snapshots, "snapshot must be saved before the first create"
        return gql(query, variables, mutation=mutation)

    apply_missing(wanted(catalogue()), tracking_gql, snap)
    assert len(created) == 4
    (name, payload), = snapshots
    assert re.fullmatch(r"\d{8}T\d{6}Z-apply_redirects", name)
    assert payload == [{"id": "gid://shopify/UrlRedirect/1", "path": "/products/old", "target": "/products/new"}]


def test_apply_with_nothing_missing_takes_no_snapshot():
    from tools.catalogue.apply_redirects import apply_missing
    existing = [Redirect(r.path, r.target, id=f"gid://shopify/UrlRedirect/{i}")
                for i, r in enumerate(wanted(catalogue()))]
    created, snapshots = [], []
    gql, snap = fake_store(existing, created, snapshots)
    apply_missing(wanted(catalogue()), gql, snap)
    assert created == [] and snapshots == []
