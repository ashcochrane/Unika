"""Price report the owner reads and approves before anything is changed on the store.

`write_report` writes `price_report.html` (one self-contained page, no JS) and `price_report.csv`
(the first table). Table 1 is every existing variant that has a price change, biggest store move
first. Table 2 is every product the tool will create. No customer data is read or written.

    python -m tools.catalogue.report            # UNIKA_PRICELIST set; reads the live store only
"""
from __future__ import annotations

import argparse
import csv
import os
import re
from dataclasses import dataclass
from decimal import Decimal
from html import escape
from pathlib import Path
from typing import Callable, Sequence

from tools.catalogue.diff import ChangeSet, PriceChange, diff, pick_current, sku_index
from tools.catalogue.model import ProductSpec, VariantSpec
from tools.catalogue.store import LiveVariant, StoreState

OUT = Path(__file__).parent / "out"
MARKET_NAMES = {"nz": "NZ store", "nz-trade": "NZ trade", "au-trade": "AU trade"}
FLAG_WARNING = re.compile(r"^Shopify prices row (\S+) \(")
CSV_FIELDS = ("kind", "handle", "old_handle", "variant", "sku", "current_store", "new_store",
              "store_change_pct", "nz_trade", "au_trade", "flag", "note")
EXISTING, NEW_VARIANT, PRODUCT_CHANGE = "existing variant", "new variant", "product change"


def nz(v: Decimal) -> str:
    return f"NZ${v:,.2f}"


def au(v: Decimal) -> str:
    return f"AU${v:,.2f}"


def pct(old: Decimal, new: Decimal) -> Decimal | None:
    return None if old == 0 else (new - old) / old * 100


def pct_text(p: Decimal | None) -> str:
    return "n/a" if p is None else f"{p:+.1f}%"


@dataclass
class Row:
    handle: str
    old_handle: str
    variant: str
    sku: str
    current_store: Decimal | None
    new_store: Decimal | None
    nz_trade: str
    au_trade: str
    flag: str
    kind: str = EXISTING
    note: str = ""

    @property
    def change(self) -> Decimal | None:
        if self.current_store is None or self.new_store is None:
            return None
        return pct(self.current_store, self.new_store)


def existing_rows(cs: ChangeSet, catalogue: Sequence[ProductSpec], store: StoreState) -> list[Row]:
    changes: dict[tuple[str, str], PriceChange] = {(c.sku, c.field): c for c in cs.price_changes}
    flags = {m.group(1): w.split("): ", 1)[1] for w in getattr(catalogue, "warnings", [])
             if (m := FLAG_WARNING.match(w))}
    index = sku_index(store)

    rows: list[Row] = []
    for spec in catalogue:
        for v in spec.variants:
            found = pick_current(index, v.sku, spec.handle)
            if found is None:
                continue  # not live: a new variant, shown in the product-updates / new-products tables
            live_product, lv = found
            old_handle = live_product.handle
            mine = [changes.get((v.sku, f)) for f in ("store", "nz-trade", "au-trade")]
            if not any(mine):
                continue
            rows.append(Row(
                handle=spec.handle, old_handle=old_handle, variant=" / ".join(v.options),
                sku=v.sku, current_store=lv.price, new_store=v.store_price,
                nz_trade=_trade_text(mine[1], v.nz_trade if "nz-trade" in spec.markets else None, nz),
                au_trade=_trade_text(mine[2], v.au_trade if "au-trade" in spec.markets else None, au),
                flag=flags.get(v.sku, "")))
    rows.sort(key=lambda r: abs(r.change) if r.change is not None else Decimal("Infinity"), reverse=True)
    return rows


def update_rows(cs: ChangeSet, catalogue: Sequence[ProductSpec]) -> list[Row]:
    """Everything the plan changes on products that already exist, other than repricing a live
    variant: variants being added (with their prices), changed option values, title/status/template."""
    specs = {p.handle: p for p in catalogue}
    rows: list[Row] = []
    for u in sorted(cs.update_products, key=lambda u: u.handle):
        spec = specs[u.handle]
        if u.changes:
            note = "; ".join(f"{k}: {_show(old)} → {_show(new)}" for k, (old, new) in sorted(u.changes.items()))
            rows.append(Row(u.handle, u.handle, "", "", None, None, "", "", "", PRODUCT_CHANGE, note))
        for sku, (old, new) in sorted(u.variant_options.items()):
            rows.append(Row(u.handle, u.handle, " / ".join(new), sku, None, None, "", "", "",
                            PRODUCT_CHANGE, f"option values: {' / '.join(old)} → {' / '.join(new)}"))
        for v in u.new_variants:
            rows.append(Row(
                u.handle, u.handle, " / ".join(v.options), v.sku, None, v.store_price,
                nz(v.nz_trade) if "nz-trade" in spec.markets else "—",
                au(v.au_trade) if "au-trade" in spec.markets and v.au_trade is not None else "—",
                "", NEW_VARIANT))
    return rows


def _show(value) -> str:
    return "none" if value is None else (" / ".join(value) if isinstance(value, tuple) else str(value))


def _trade_text(change: PriceChange | None, wanted: Decimal | None, fmt: Callable) -> str:
    if change is None:
        return "—" if wanted is None else f"{fmt(wanted)} (no change)"
    return fmt(change.new) if change.field == "au-trade" else (
        f"{'none' if change.old is None else fmt(change.old)} → {fmt(change.new)}")


def _price_text(v: VariantSpec, markets: frozenset) -> str:
    parts = [f"store {nz(v.store_price)}"]
    if "nz-trade" in markets:
        parts.append(f"NZ trade {nz(v.nz_trade)}")
    if "au-trade" in markets and v.au_trade is not None:
        parts.append(f"AU trade {au(v.au_trade)}")
    return ", ".join(parts)


# --- rendering --------------------------------------------------------------------------

CSS = """
body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;margin:16px;color:#1c1c1c;line-height:1.4}
h1{font-size:1.4em}h2{font-size:1.15em;margin-top:2em}
.wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
table{border-collapse:collapse;font-size:.9em}
th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top;white-space:nowrap}
th{background:#f1f1f1;position:sticky;top:0}
td.num{text-align:right}
.up{color:#a33}.down{color:#1a6b2f}
.warn{background:#fff6dc;border:1px solid #e3c766;padding:8px 14px;border-radius:4px}
.miss{color:#a33;font-weight:600}
td.wrap-ok{white-space:normal;min-width:16em}
"""


def _table(headers: Sequence[str], rows: Sequence[Sequence[str]], numeric: Sequence[int] = ()) -> str:
    head = "".join(f"<th>{escape(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(
        f'<td class="num">{c}</td>' if i in numeric else f"<td>{c}</td>" for i, c in enumerate(r)) + "</tr>"
        for r in rows)
    return f'<div class="wrap"><table><tr>{head}</tr>{body}</table></div>'


def render(cs: ChangeSet, rows: Sequence[Row], catalogue: Sequence[ProductSpec],
           has_image: Callable[[str], bool]) -> str:
    warnings = getattr(catalogue, "warnings", [])
    summary = [f"Products to create: {len(cs.create_products)}",
               f"Existing variants repriced: {len(rows)}",
               f"Redirects to create: {len(cs.redirects_to_create)}"]
    li = lambda items: "<ul>" + "".join(f"<li>{escape(i)}</li>" for i in items) + "</ul>"
    warn_html = (f'<div class="warn"><strong>Check these in the price sheet</strong>{li(warnings)}</div>'
                 if warnings else "<p>No warnings from the price sheet.</p>")

    t1 = []
    for r in rows:
        ch = r.change
        cls = "" if ch is None or ch == 0 else (' class="up"' if ch > 0 else ' class="down"')
        handles = escape(r.handle) if r.handle == r.old_handle else (
            f"{escape(r.handle)}<br><small>was {escape(r.old_handle)}</small>")
        t1.append([handles, escape(r.variant), escape(r.sku), nz(r.current_store), nz(r.new_store),
                   f"<span{cls}>{pct_text(ch)}</span>", escape(r.nz_trade), escape(r.au_trade),
                   escape(r.flag)])
    t1_html = _table(("Product (new handle)", "Variant", "SKU", "Current store", "New store", "Δ% store",
                      "NZ trade (current → new)", "AU trade (new)", "Sheet flag"), t1, numeric=(3, 4, 5))

    t2 = []
    for p in sorted(cs.create_products, key=lambda p: p.title.lower()):
        img = "Image: yes" if has_image(p.handle) else '<span class="miss">Image: MISSING</span>'
        t2.append([escape(p.title), "<br>".join(escape(v.sku) for v in p.variants), escape(p.status),
                   escape(", ".join(MARKET_NAMES.get(m, m) for m in sorted(p.markets)) or "none"),
                   "<br>".join(escape(_price_text(v, p.markets)) for v in p.variants), img])
    t2_html = _table(("Title", "SKU", "Status", "Markets", "Prices", "Image"), t2)

    ups = update_rows(cs, catalogue)
    t_up = [[escape(u.handle), escape(u.kind), escape(u.variant), escape(u.sku),
             "" if u.new_store is None else nz(u.new_store), escape(u.nz_trade), escape(u.au_trade),
             escape(u.note)] for u in ups]
    t_up_html = _table(("Product", "What changes", "Variant", "SKU", "Store price", "NZ trade",
                        "AU trade", "Detail"), t_up, numeric=(4,))

    t3 = [[escape(r.path), escape(r.target)] for r in sorted(cs.redirects_to_create, key=lambda r: r.path)]
    t3_html = _table(("Old address", "Goes to"), t3)

    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Unika price report</title><style>{CSS}</style></head><body>
<h1>Unika price report</h1>
<p>Nothing has been changed on the store. Approve this report and the prices below go live.</p>
<h2 id="warnings">Warnings and summary</h2>
{warn_html}
{li(summary)}
<h2 id="existing-variants">Existing variants: price changes ({len(rows)})</h2>
<p>Biggest store-price change first. “none →” means the
trade price is being set for the first time. Scroll sideways on a phone.
Variants with no price change are not listed.</p>
{t1_html}
<h2 id="product-updates">Changes to existing products ({len(ups)})</h2>
<p>Variants being added to products already on the store (with their prices), and title, status or
option changes.</p>
{t_up_html}
<h2 id="new-products">New products ({len(cs.create_products)})</h2>
<p>ColorFill colours already listed in the first table move onto their new colour page and appear here too.</p>
{t2_html}
<h2 id="redirects">Redirects ({len(cs.redirects_to_create)})</h2>
<p>Old addresses that will forward to the new product page.</p>
{t3_html}
</body></html>
"""


def write_report(cs: ChangeSet, out: Path, *, catalogue: Sequence[ProductSpec], store: StoreState,
                 has_image: Callable[[str], bool] | None = None) -> Path:
    if has_image is None:
        from tools.catalogue.images import has_image
    out.mkdir(parents=True, exist_ok=True)
    rows = existing_rows(cs, catalogue, store)
    html_path = out / "price_report.html"
    html_path.write_text(render(cs, rows, catalogue, has_image), encoding="utf-8")
    with (out / "price_report.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, CSV_FIELDS)
        w.writeheader()
        for r in [*rows, *update_rows(cs, catalogue)]:
            w.writerow({"kind": r.kind, "handle": r.handle, "old_handle": r.old_handle,
                        "variant": r.variant, "sku": r.sku,
                        "current_store": "" if r.current_store is None else nz(r.current_store),
                        "new_store": "" if r.new_store is None else nz(r.new_store),
                        "store_change_pct": "" if r.current_store is None else pct_text(r.change),
                        "nz_trade": r.nz_trade, "au_trade": r.au_trade, "flag": r.flag,
                        "note": r.note})
    return html_path


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pricelist", nargs="?", default=os.environ.get("UNIKA_PRICELIST"))
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args(argv)
    if not args.pricelist:
        ap.error("give the price list path or set UNIKA_PRICELIST")

    from tools.catalogue.images import has_image
    from tools.catalogue.model import build_catalogue
    from tools.catalogue.pricelist import load_pricelist
    from tools.catalogue.store import fetch_laminate_matches, fetch_store

    store = fetch_store()
    catalogue = build_catalogue(load_pricelist(Path(args.pricelist)), has_image, fetch_laminate_matches())
    print(write_report(diff(catalogue, store), args.out, catalogue=catalogue, store=store))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
