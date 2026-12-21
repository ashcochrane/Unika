"""Read the IPS landed-cost price list workbook. Columns are found by header name."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

import openpyxl

HEADER_ROW = 4


class PriceListError(Exception):
    pass


@dataclass(frozen=True)
class Sku:
    part_no: str
    supplier_code: str
    category: str
    description: str
    dg: bool
    unit_size: str
    pack_qty: int
    landed_nzd_unit: Decimal
    wholesale_nzd_unit: Decimal | None
    wholesale_nzd_outer: Decimal | None
    retail_nzd_unit: Decimal | None
    au_trade_aud_unit: Decimal | None
    au_trade_aud_outer: Decimal | None
    status_nz: str
    status_au: str
    outer_l_cm: Decimal | None
    outer_w_cm: Decimal | None
    outer_h_cm: Decimal | None
    outer_weight_kg: Decimal | None


@dataclass(frozen=True)
class ShopifyRow:
    handle: str
    title: str
    variant_title: str
    sku: str
    part_no: str
    units: int
    current_price: Decimal
    new_store_price: Decimal
    nz_trade: Decimal
    au_trade: Decimal | None
    status_nz: str
    status_au: str
    flag: str | None


@dataclass(frozen=True)
class PriceList:
    skus: dict[str, Sku]
    shopify_rows: list[ShopifyRow]
    settings: dict
    duplicate_part_nos: tuple[str, ...] = ()  # part nos on >1 Products row; the first row wins


def _blank(v) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _text(v) -> str:
    return "" if _blank(v) else str(v).strip()


def _dec(v) -> Decimal | None:
    return None if _blank(v) else Decimal(str(v).strip())


def _part_no(v) -> str:
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def _rows(ws, sheet: str, required: list[str]):
    """Yield dict(header -> value) for each non-blank data row; fail on missing headers."""
    headers = {}
    for idx, cell in enumerate(ws[HEADER_ROW]):
        if not _blank(cell.value):
            headers.setdefault(str(cell.value).strip(), idx)
    missing = [h for h in required if h not in headers]
    if missing:
        raise PriceListError(f"{sheet}: missing column(s) {', '.join(repr(m) for m in missing)}")
    for values in ws.iter_rows(min_row=HEADER_ROW + 1, values_only=True):
        if all(_blank(values[headers[h]] if headers[h] < len(values) else None) for h in required):
            continue
        yield {h: (values[i] if i < len(values) else None) for h, i in headers.items()}


PRODUCT_COLS = [
    "Part No (IPS)", "Supplier Code", "Category", "Description", "DG", "Unit Size", "Pack Qty",
    "Outer L (cm)", "Outer W (cm)", "Outer H (cm)", "Outer Weight (kg)",
    "Landed Cost NZ$ / unit", "Wholesale Price NZ$ / outer", "Wholesale Price NZ$ / unit",
    "Retail Price NZ$ / unit", "Status NZ", "Status AU",
    "AU Trade Price AU$ / outer", "AU Trade Price AU$ / unit",
]
SHOPIFY_COLS = [
    "Shopify Handle", "Product Title", "Variant", "Variant SKU", "IPS Part No (lookup)",
    "Units in Variant", "Status NZ", "Status AU", "Current Shopify Price NZ$",
    "New Store Price NZ$", "NZ Trade Price NZ$", "AU Trade Price AU$", "Flags",
]


def _read_skus(ws) -> tuple[dict[str, Sku], tuple[str, ...]]:
    skus: dict[str, Sku] = {}
    dupes: list[str] = []
    for r in _rows(ws, "Products", PRODUCT_COLS):
        if _blank(r["Part No (IPS)"]):
            continue
        part = _part_no(r["Part No (IPS)"])
        if part in skus:
            dupes.append(part)
            continue
        skus[part] = Sku(
            part_no=part,
            supplier_code=_text(r["Supplier Code"]),
            category=_text(r["Category"]),
            description=_text(r["Description"]),
            dg=_text(r["DG"]).upper() == "DG",
            unit_size=_text(r["Unit Size"]),
            pack_qty=int(r["Pack Qty"]),
            landed_nzd_unit=_dec(r["Landed Cost NZ$ / unit"]),
            wholesale_nzd_unit=_dec(r["Wholesale Price NZ$ / unit"]),
            wholesale_nzd_outer=_dec(r["Wholesale Price NZ$ / outer"]),
            retail_nzd_unit=_dec(r["Retail Price NZ$ / unit"]),
            au_trade_aud_unit=_dec(r["AU Trade Price AU$ / unit"]),
            au_trade_aud_outer=_dec(r["AU Trade Price AU$ / outer"]),
            status_nz=_text(r["Status NZ"]),
            status_au=_text(r["Status AU"]),
            outer_l_cm=_dec(r["Outer L (cm)"]),
            outer_w_cm=_dec(r["Outer W (cm)"]),
            outer_h_cm=_dec(r["Outer H (cm)"]),
            outer_weight_kg=_dec(r["Outer Weight (kg)"]),
        )
    return skus, tuple(dupes)


def _read_shopify_rows(ws) -> list[ShopifyRow]:
    out = []
    for r in _rows(ws, "Shopify prices", SHOPIFY_COLS):
        if _blank(r["Variant SKU"]):
            continue
        out.append(ShopifyRow(
            handle=_text(r["Shopify Handle"]),
            title=_text(r["Product Title"]),
            variant_title=_text(r["Variant"]),
            sku=_text(r["Variant SKU"]),
            part_no=_part_no(r["IPS Part No (lookup)"]),
            units=int(r["Units in Variant"]),
            current_price=_dec(r["Current Shopify Price NZ$"]),
            new_store_price=_dec(r["New Store Price NZ$"]),
            nz_trade=_dec(r["NZ Trade Price NZ$"]),
            au_trade=_dec(r["AU Trade Price AU$"]),
            status_nz=_text(r["Status NZ"]),
            status_au=_text(r["Status AU"]),
            flag=_text(r["Flags"]) or None,
        ))
    return out


def _read_settings(ws) -> dict:
    """Label (col B) -> value (col C) for the 'Current values' block only."""
    settings, inside = {}, False
    for row in ws.iter_rows(min_col=2, max_col=3, values_only=True):
        label, value = row
        if isinstance(label, str) and label.startswith("Current values"):
            inside = True
        elif inside and (_blank(label) or (isinstance(label, str) and label.startswith("Rate history"))):
            break
        elif inside:
            settings[label.strip()] = value
    return settings


def load_pricelist(path: Path) -> PriceList:
    wb = openpyxl.load_workbook(path, data_only=True)
    for name in ("Products", "Shopify prices", "Settings"):
        if name not in wb.sheetnames:
            raise PriceListError(f"missing sheet {name!r}")
    skus, dupes = _read_skus(wb["Products"])
    return PriceList(
        skus=skus,
        duplicate_part_nos=dupes,
        shopify_rows=_read_shopify_rows(wb["Shopify prices"]),
        settings=_read_settings(wb["Settings"]),
    )
