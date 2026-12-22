"""Builds pricelist_min.xlsx: a tiny, made-up stand-in for the IPS price list.

Run: tools/catalogue/.venv/bin/python tools/catalogue/tests/fixtures/make_fixture.py
All values are invented sample data, not copied from the real workbook.
"""
from pathlib import Path

import openpyxl

OUT = Path(__file__).parent / "pricelist_min.xlsx"

PRODUCTS_HEADERS = [
    "Part No (IPS)", "Supplier Code", "Category", "Description", "DG", "Unit Size",
    "Pack Qty", "Outer L (cm)", "Outer W (cm)", "Outer H (cm)", "Outer Weight (kg)",
    "Landed Cost NZ$ / unit", "Wholesale Price NZ$ / outer", "Wholesale Price NZ$ / unit",
    "Retail Price NZ$ / unit", "Status NZ", "Status AU",
    "AU Trade Price AU$ / outer", "AU Trade Price AU$ / unit",
]
# part, code, category, desc, dg, size, pack, L, W, H, kg, landed, ws_outer, ws_unit, retail, nz, au, au_outer, au_unit
PRODUCTS = [
    [71100961.0, "CB402 ", "COLORFILLBOXEDKIT", "BLACK", "DG", "25G", 10.0, 20.5, 8.0, 16.5, 0.6, 11.0, 150.0, 15.0, 17.0, "Active", "On hold", None, None],
    [71100962.0, "CT402", "COLORFILLTUBE", "BLACK", "DG", "150G", 12.0, 25.0, 12.0, 18.0, 2.4, 9.0, 130.0, 10.8, 14.0, "Active", "On hold", None, None],
    [71100970.0, "TS100", "TOPSEAL", "TOPSEAL CLEAR", "Non-DG", "310ML", 12.0, 30.0, 20.0, 25.0, 6.0, 5.0, 80.0, 6.5, 9.0, "Active", "Active", 90.0, 7.5],
    [71100980.0, "CL200", "CLEANERS", "CLEANER", "Non-DG", "500ML", 6.0, 20.0, 15.0, 22.0, 3.0, 4.0, 36.0, 6.0, 8.0, "Active", "Active", 40.0, 6.7],
    [71100990.0, "XX001", "JIGS", "OLD JIG", "Non-DG", "1", 1.0, None, None, None, None, 50.0, None, None, None, "On hold", "On hold", None, None],
    [71101000.0, "AU777", "MITREBOND", "MITRE ADHESIVE", "Non-DG", "50ML", 24.0, 30.0, 20.0, 15.0, 4.0, 3.0, 70.0, 2.9, 4.0, "Active", "Active", 72.0, 3.0],
]

SHOPIFY_HEADERS = [
    "Shopify Handle", "Product Title", "Variant", "Variant SKU", "IPS Part No (lookup)",
    "Units in Variant", "Products Tab Description", "Pack Qty (outer)", "DG", "Status NZ",
    "Status AU", "Current Shopify Price NZ$", "New Store Price NZ$", "Price Basis",
    "Change %", "NZ Trade Price NZ$", "AU Trade Price AU$", "Flags",
]
SHOPIFY = [
    ["colorfill-box", "ColorFill Box", "Black", "71100961-CB402", 71100961.0, 1.0, "BLACK", 10, "DG", "Active", "On hold", 16.0, 17.0, "Retail unit", 0.06, 15.0, None, None],
    ["colorfill-box", "ColorFill Box", "Black outer", "71100961-CB402-10", 71100961.0, 10.0, "BLACK", 10, "DG", "Active", "On hold", 150.0, 150.0, "Wholesale outer", 0.0, 150.0, None, None],
    ["topseal", "TopSeal", "Default Title", "71100970-TS100", 71100970.0, 1.0, "TOPSEAL CLEAR", 12, "Non-DG", "Active", "Active", 8.0, 9.0, "Retail unit", 0.12, 6.5, 7.5, "Check price"],
]


def build() -> None:
    wb = openpyxl.Workbook()
    wb.active.title = "How to use"
    for name, headers, rows in (
        ("Products", PRODUCTS_HEADERS, PRODUCTS),
        ("Shopify prices", SHOPIFY_HEADERS, SHOPIFY),
    ):
        ws = wb.create_sheet(name)
        ws["A1"] = name
        for col, h in enumerate(headers, 1):
            ws.cell(row=4, column=col, value=h)
        r = 5
        for row in rows:
            for col, v in enumerate(row, 1):
                ws.cell(row=r, column=col, value=v)
            r += 1
        r += 2  # blank rows must be skipped
        ws.cell(row=r, column=1, value=None)
    st = wb.create_sheet("Settings")
    st["B2"] = "Current values (used on the Products tab)"
    st["B3"], st["C3"] = "GB£ → NZ$ exchange rate", 2.0
    st["B4"], st["C4"] = "Freight & clearance %", 0.25
    st["B5"], st["C5"] = "NZ$ → AU$ exchange rate", 0.8
    st["B7"] = "Rate history – add a new row each quarter"
    st["B8"], st["C8"] = "Effective date", "GB£ → NZ$ rate"
    wb.save(OUT)


if __name__ == "__main__":
    build()
