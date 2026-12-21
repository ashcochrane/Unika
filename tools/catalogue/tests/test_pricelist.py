import os
import shutil
from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest

from tools.catalogue.pricelist import PriceListError, load_pricelist

FIXTURE = Path(__file__).parent / "fixtures" / "pricelist_min.xlsx"


def test_reads_skus_by_header():
    pl = load_pricelist(FIXTURE)
    sku = pl.skus["71100961"]
    assert sku.pack_qty == 10
    assert sku.dg is True
    assert sku.status_au == "On hold"
    assert sku.supplier_code == "CB402"
    assert sku.landed_nzd_unit == Decimal("11.0")
    assert sku.au_trade_aud_unit is None
    assert pl.skus["71100980"].dg is False
    assert pl.skus["71100970"].au_trade_aud_outer == Decimal("90.0")
    assert len(pl.shopify_rows) == 3
    row = pl.shopify_rows[1]
    assert (row.sku, row.units, row.part_no) == ("71100961-CB402-10", 10, "71100961")
    assert row.flag is None and pl.shopify_rows[2].flag == "Check price"
    assert pl.settings["GB£ → NZ$ exchange rate"] == 2.0
    assert "Effective date" not in pl.settings


def test_part_no_is_string_without_decimal():
    pl = load_pricelist(FIXTURE)
    assert all(k.isdigit() and not k.endswith(".0") for k in pl.skus)
    assert all(isinstance(s.part_no, str) for s in pl.skus.values())


def test_duplicate_part_no_is_reported_not_silent(tmp_path):
    dup = tmp_path / "dup.xlsx"
    shutil.copy(FIXTURE, dup)
    wb = openpyxl.load_workbook(dup)
    ws = wb["Products"]
    for col in range(1, 20):
        ws.cell(row=15, column=col, value=ws.cell(row=5, column=col).value)
    wb.save(dup)
    pl = load_pricelist(dup)
    assert pl.duplicate_part_nos == ("71100961",)
    assert len(pl.skus) == 6


def test_blank_rows_skipped():
    assert len(load_pricelist(FIXTURE).skus) == 6


def test_missing_header_raises(tmp_path):
    bad = tmp_path / "bad.xlsx"
    shutil.copy(FIXTURE, bad)
    wb = openpyxl.load_workbook(bad)
    wb["Products"]["G4"] = "Pack Quantity"
    wb.save(bad)
    with pytest.raises(PriceListError, match="Pack Qty"):
        load_pricelist(bad)


@pytest.mark.skipif(not os.environ.get("UNIKA_PRICELIST"), reason="UNIKA_PRICELIST not set")
def test_real_file_counts():
    pl = load_pricelist(Path(os.environ["UNIKA_PRICELIST"]))
    # 169 Products rows, but 71101122 appears twice (CF081 SOFT WHITE 25G / SOFT WHITE CREAM 25G)
    assert len(pl.skus) == 168
    assert pl.duplicate_part_nos == ("71101122",)
    assert len(pl.shopify_rows) == 103
    assert sum(s.status_nz == "Active" for s in pl.skus.values()) == 142  # 143 over all 169 rows; the duplicate is Active
    assert sum(s.status_au == "Active" for s in pl.skus.values()) == 52
