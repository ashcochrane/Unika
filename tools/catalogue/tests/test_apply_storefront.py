import pytest

from tools.catalogue.apply_storefront import (
    COLORFILL_HANDLE, MENUS, ONLINE_STORE_PUBLICATION, PRODUCT_LINES, StorefrontError, StorefrontState,
    apply, describe, missing_pages, plan,
)
from tools.catalogue.shopify import ShopifyError

PROTECTED_MENUS = ("main-menu", "footer", "resources-menu", "about-menu")
PAGES = {
    "colour-matcher": "gid://shopify/Page/1",
    "order-pad": "gid://shopify/Page/2",
    "technical-documents": "gid://shopify/Page/3",
    "trade-application": "gid://shopify/Page/4",
    "shipping": "gid://shopify/Page/5",
    "returns": "gid://shopify/Page/6",
}
TYPES = frozenset({"ColorFill", "TopSeal", "MitreBond", "Bolts", "Worktop Rods", "Jigs", "Cleaner"})


def state(collections=None, menus=None, pages=None) -> StorefrontState:
    """The store before Task 2: only `colorfill` and the protected menus exist."""
    return StorefrontState(
        collections={COLORFILL_HANDLE: "gid://shopify/Collection/100", **(collections or {})},
        menus={h: f"gid://shopify/Menu/{i}" for i, h in enumerate(PROTECTED_MENUS)} | (menus or {}),
        pages=PAGES if pages is None else pages,
        product_types=TYPES,
    )


def at_target() -> StorefrontState:
    return state(collections={c.handle: f"gid://shopify/Collection/{i}" for i, c in enumerate(PRODUCT_LINES)},
                 menus={m.handle: f"gid://shopify/Menu/{10 + i}" for i, m in enumerate(MENUS)})


def by_mutation(steps, mutation):
    return [s for s in steps if s.mutation == mutation]


def item_titles(step):
    return [i["title"] for i in step.variables["items"]]


def test_plans_five_collections_and_five_menus_on_empty_state():
    steps = plan(state())

    created = by_mutation(steps, "collectionCreate")
    assert [s.variables["collection"]["handle"] for s in created] == [
        "topseal", "mitrebond", "bolts-and-rods", "jigs", "cleaners"]
    bolts = created[2].variables["collection"]["sources"][0]["source"]["inclusion"]
    assert bolts["matchType"] == "ANY"
    assert [c["productType"]["values"] for c in bolts["conditions"]] == [["Bolts"], ["Worktop Rods"]]
    assert all(c["productType"]["relation"] == "EQUALS" for c in bolts["conditions"])

    published = by_mutation(steps, "publishablePublish")
    assert len(published) == 5
    assert all(s.variables["input"] == [{"publicationId": ONLINE_STORE_PUBLICATION}] for s in published)

    menus = {s.variables["handle"]: s for s in by_mutation(steps, "menuCreate")}
    assert list(menus) == ["header-products", "header-tools", "footer-shop", "footer-trade", "footer-help"]
    lines = ["ColorFill", "TopSeal", "MitreBond", "Bolts and rods", "Jigs", "Cleaners"]
    assert item_titles(menus["header-products"]) == lines
    assert item_titles(menus["footer-shop"]) == lines
    assert item_titles(menus["header-tools"]) == ["Colour matcher", "Quick order pad", "Technical documents"]
    assert item_titles(menus["footer-trade"]) == [
        "Apply for an account", "Quick order pad", "Your orders and invoices"]
    assert item_titles(menus["footer-help"]) == ["Colour matcher", "Technical documents", "Shipping", "Returns"]
    assert menus["footer-trade"].variables["items"][2] == {
        "title": "Your orders and invoices", "type": "HTTP", "url": "/account"}
    assert menus["header-tools"].variables["items"][0] == {
        "title": "Colour matcher", "type": "PAGE", "resourceId": PAGES["colour-matcher"]}
    # ColorFill already exists; new lines point at the id their create step yields
    shown = describe(steps)
    assert "gid://shopify/Collection/100" in "\n".join(shown)
    assert "<id from collection:topseal>" in "\n".join(shown)
    assert set(s.mutation for s in steps) == {"collectionCreate", "publishablePublish", "menuCreate"}


def test_plans_nothing_when_all_exist():
    assert plan(at_target()) == []
    assert describe([]) == ["nothing to do: the product-line collections and menus all exist"]


def test_leaves_existing_collection_alone_and_links_menus_to_it():
    steps = plan(state(collections={"cleaners": "gid://shopify/Collection/200"}))

    handles = [s.variables["collection"]["handle"] for s in by_mutation(steps, "collectionCreate")]
    assert "cleaners" not in handles
    assert not any(s.variables["id"] == "gid://shopify/Collection/200" for s in by_mutation(steps, "publishablePublish"))
    header = next(s for s in steps if s.mutation == "menuCreate" and s.variables["handle"] == "header-products")
    assert header.variables["items"][5] == {
        "title": "Cleaners", "type": "COLLECTION", "resourceId": "gid://shopify/Collection/200"}


def test_never_plans_a_change_to_protected_menus():
    for steps in (plan(state()), plan(state(menus={"header-tools": "gid://shopify/Menu/50"}))):
        text = repr([(s.mutation, s.variables) for s in steps])
        for handle in PROTECTED_MENUS:
            assert f"'{handle}'" not in text
        assert all(s.variables["handle"] not in PROTECTED_MENUS for s in by_mutation(steps, "menuCreate"))


def test_missing_page_is_left_out_and_reported():
    pages = {k: v for k, v in PAGES.items() if k != "returns"}
    steps = plan(state(pages=pages))

    help_menu = next(s for s in steps if s.mutation == "menuCreate" and s.variables["handle"] == "footer-help")
    assert item_titles(help_menu) == ["Colour matcher", "Technical documents", "Shipping"]
    assert missing_pages(state(pages=pages)) == ["returns (footer-help: Returns)"]
    assert missing_pages(state()) == []


def test_refuses_without_colorfill_collection():
    s = state()
    del s.collections[COLORFILL_HANDLE]
    with pytest.raises(StorefrontError, match="colorfill"):
        plan(s)


def test_refuses_a_rule_that_matches_no_product_type():
    s = state()
    s.product_types = TYPES - {"Jigs"}
    with pytest.raises(StorefrontError, match="Jigs"):
        plan(s)


class FakeStore:
    def __init__(self, fail_on=None):
        self.calls = []
        self.fail_on = fail_on

    def snapshot(self, name, payload):
        self.calls.append(("snapshot", name, payload))
        return f"/snapshots/{name}.json"

    def gql(self, query, variables=None, *, mutation=False):
        assert mutation
        root = query.split("{", 2)[1].split("(")[0].strip()
        n = sum(1 for c in self.calls if c[0] == "gql")
        self.calls.append(("gql", root, variables))
        if self.fail_on == n:
            raise ShopifyError("Handle has already been taken")
        if root == "collectionCreate":
            return {"collectionCreate": {"collection": {"id": f"gid://shopify/Collection/new{n}"}}}
        return {root: {}}


def test_apply_snapshots_before_first_mutation():
    store = FakeStore()
    s = state()
    apply(plan(s), s, store.gql, store.snapshot)

    assert store.calls[0][0] == "snapshot"
    assert "apply_storefront" in store.calls[0][1]
    assert store.calls[0][2] == s.to_dict()
    gql_calls = store.calls[1:]
    assert all(c[0] == "gql" for c in gql_calls)
    # the publish of a new collection uses the id its create returned
    assert gql_calls[0][1] == "collectionCreate" and gql_calls[1][1] == "publishablePublish"
    assert gql_calls[1][2]["id"] == "gid://shopify/Collection/new0"
    header = next(c for c in gql_calls if c[1] == "menuCreate" and c[2]["handle"] == "header-products")
    assert header[2]["items"][1]["resourceId"] == "gid://shopify/Collection/new0"


def test_apply_does_nothing_when_plan_is_empty():
    store = FakeStore()
    apply([], at_target(), store.gql, store.snapshot)
    assert store.calls == []


def test_apply_stops_on_first_error():
    store = FakeStore(fail_on=2)  # third mutation: create mitrebond
    steps = plan(state())
    with pytest.raises(StorefrontError) as err:
        apply(steps, state(), store.gql, store.snapshot)

    assert len([c for c in store.calls if c[0] == "gql"]) == 3
    message = str(err.value)
    assert "Handle has already been taken" in message
    assert steps[2].describe in message
    assert steps[0].describe in message and steps[1].describe in message  # what was done is reported
