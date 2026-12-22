"""In-memory PriceList builders for model tests (no workbook needed)."""
from dataclasses import replace
from decimal import Decimal

from tools.catalogue.pricelist import PriceList, ShopifyRow, Sku

D = Decimal


def sku(part_no, supplier_code, category, description, **kw) -> Sku:
    base = Sku(
        part_no=part_no, supplier_code=supplier_code, category=category, description=description,
        dg=True, unit_size="25G", pack_qty=9,
        landed_nzd_unit=D("8.631125"),
        wholesale_nzd_unit=D("11.65201875"), wholesale_nzd_outer=D("104.8681688"),
        retail_nzd_unit=D("13.37824375"),
        au_trade_aud_unit=D("11.60541068"), au_trade_aud_outer=D("104.4486961"),
        status_nz="Active", status_au="On hold",
        outer_l_cm=D("12.5"), outer_w_cm=D("6.0"), outer_h_cm=D("6.0"), outer_weight_kg=D("0.362"),
    )
    return replace(base, **kw)


def tube(code, part_no, name, **kw) -> Sku:
    return sku(part_no, f"CF{code}", "COLORFILL", f"{name} 25G", **kw)


def box(code, part_no, name, **kw) -> Sku:
    kw = {"pack_qty": 10, "wholesale_nzd_unit": D("15.107445"), "wholesale_nzd_outer": D("151.07445"),
          "retail_nzd_unit": D("17.345585"), "au_trade_aud_unit": D("15.04701522"),
          "outer_l_cm": D("20.5"), "outer_w_cm": D("8.0"), "outer_h_cm": D("16.5"),
          "outer_weight_kg": D("0.6"), **kw}
    return sku(part_no, f"CB{code}", "COLORFILLBOXEDKIT", name, **kw)


def row(handle, title, variant_title, sku_, part_no, units, store, nz, au=None, **kw) -> ShopifyRow:
    return ShopifyRow(
        handle=handle, title=title, variant_title=variant_title, sku=sku_, part_no=part_no,
        units=units, current_price=D(store), new_store_price=D(store), nz_trade=D(nz),
        au_trade=None if au is None else D(au),
        status_nz=kw.get("status_nz", "Active"), status_au=kw.get("status_au", "On hold"),
        flag=kw.get("flag"),
    )


def pricelist(skus, rows=(), dupes=()) -> PriceList:
    return PriceList(skus={s.part_no: s for s in skus}, shopify_rows=list(rows), settings={},
                     duplicate_part_nos=tuple(dupes))
