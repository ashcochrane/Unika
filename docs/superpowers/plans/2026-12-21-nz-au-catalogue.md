# NZ + AU Catalogue Load Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Load every price-list SKU onto unika.co.nz with correct NZ retail, NZ trade and AU trade prices, restructure ColorFill to one page per colour, and set markets up the way Shopify recommends — AU built but switched off.

**Architecture:** A small Python tool (`tools/catalogue/`) reads the IPS price list, builds the _desired_ catalogue as plain data, diffs it against a snapshot of the live store, and applies changes through `shopify store execute` — dry-run by default, idempotent, keyed on SKU, snapshot-before-write. Theme changes (colour siblings, matcher, order pad) go on a branch and the dev theme. Nothing customer-visible changes until the owner approves the price report and the dev theme.

**Tech Stack:** Python 3.12 (openpyxl, Pillow, pytest), Shopify CLI 5.x `shopify store execute` (Admin GraphQL 2026-10), Shopify AI Toolkit validator for every GraphQL operation, Liquid (Dawn), Shopify Bundles app (multipacks).

**Spec:** `docs/superpowers/specs/2026-12-21-nz-au-catalogue-design.md`

## Global Constraints

- Store `unika-nz.myshopify.com`; dev theme `130931064929`. **Merging to `main` deploys.** `git pull` before branching and before merging.
- Work on branch `feature/nz-au-catalogue`.
- Every write command defaults to dry-run; writes need `--apply`. Every `--apply` first saves a JSON snapshot of the affected objects to `tools/catalogue/snapshots/<UTC timestamp>-<command>.json`.
- Every GraphQL operation is validated with the AI Toolkit validator (`--api admin --version 2026-10`) before first use. Do not pass the user prompt or session ids to it.
- Catalog slots: NZ Trade = 1, AU Trade = 2. **Never create a third catalog.**
- Never hardcode NZD or `$` in Liquid — `money_with_currency`.
- All prices ex GST, rounded to 2 dp (round half up) at the moment they are written.
- Existing SKUs are not renamed. New SKUs: `<IPS part no>-<supplier code>`; outer variants of new products append `-<pack qty>` (e.g. `71101618-CJ20001BOX-50`), matching the existing `variant-code-map` shape `<internal>-<code>[-<packsize>]`.
- No product is set ACTIVE without at least one image.
- No existing product URL may 404: every removed or drafted handle gets a 301.
- AU Trade market stays **disabled** at the end of this plan.
- Price changes to live variants happen only in Task 11, after the owner approves the report from Task 6.
- Claude never sends email; the IPS request is a draft.
- Tooling lives outside the theme: add `tools/*` to `.shopifyignore`.

## Review Focus

1. **Colour pairing by code number, not name** — `CF319 "STARDUST"` and `CF086 "STARDUST 25G"` share a name; `CB319` is "B&Q STARDUST". Pair CB↔CF by the numeric part (`319`↔`319`). Test in Task 3.
2. **Variants the sheet doesn't know** — a live Shopify variant whose SKU is not in the price list must be reported and left untouched, never deleted or repriced. Test in Task 5.
3. **Liquid's 20-handle `all_products` limit** — the Colour Matcher builds its code map from `all_products[handle]`, which silently returns nothing past 20 unique handles per page. 41 colour products break it. Read from a collection instead. Test in Task 9.
4. **Metaobject loop limit** — `colorfill-hex-map` loops `limit: 250` over 299 laminates, so late-listed codes get no swatch hex. Raise the limit with pagination. Test in Task 9.
5. **Re-running after a partial failure** — a rerun of any `--apply` must create nothing twice (no duplicate products, prices, redirects, bundles). Test in Tasks 5 and 7.

---

### Task 1: Access, branch and tool scaffold

**Files:**

- Create: `tools/catalogue/requirements.txt`, `tools/catalogue/__init__.py`, `tools/catalogue/shopify.py`, `tools/catalogue/tests/test_shopify.py`, `tools/catalogue/README.md`
- Modify: `.shopifyignore` (add `tools/*`), `.gitignore` (add `tools/catalogue/.venv/`, `tools/catalogue/snapshots/`, `tools/catalogue/out/`)

**Interfaces:**

- Produces: `gql(query: str, variables: dict | None = None, *, mutation: bool = False) -> dict` — runs `shopify store execute --store unika-nz.myshopify.com --json [--allow-mutations] --query … --variables …`, returns `data`, raises `ShopifyError(message, errors)` on any `error` or `userErrors`. `snapshot(name: str, payload: dict) -> Path`.

- [ ] **Step 1:** `git pull && git switch -c feature/nz-au-catalogue`.
- [ ] **Step 2:** Re-auth once with the full scope set (owner approves in the browser):
      `shopify store auth --store unika-nz.myshopify.com --scopes read_products,write_products,read_inventory,write_inventory,read_locations,write_locations,read_markets,write_markets,read_publications,write_publications,read_customers,write_customers,read_companies,write_companies,read_discounts,write_discounts,read_orders,read_shipping,write_shipping,read_content,write_content,read_files,write_files,read_translations,write_translations,read_locales,read_metaobjects,read_legal_policies,read_online_store_navigation,write_online_store_navigation`
      If a scope name is rejected, drop it, note it in `tools/catalogue/README.md`, and continue. Expected: `✔ Authenticated … against unika-nz.myshopify.com`.
- [ ] **Step 3: Failing tests** in `test_shopify.py` with `subprocess.run` monkeypatched:
  - `test_gql_returns_data` — stdout `{"data":{"shop":{"name":"Unika"}}}` → `{"shop":{"name":"Unika"}}`.
  - `test_gql_raises_on_error_envelope` — stdout `{"error":{"tryMessage":"Access denied"}}` → `ShopifyError` containing `Access denied`.
  - `test_gql_raises_on_user_errors` — any nested `userErrors: [{"message":"x"}]` → `ShopifyError`.
  - `test_mutation_flag_adds_allow_mutations` — argv contains `--allow-mutations` only when `mutation=True`.
- [ ] **Step 4:** Run `tools/catalogue/.venv/bin/pytest tools/catalogue/tests/test_shopify.py -q` → 4 failed.
- [ ] **Step 5:** Implement `gql` and `snapshot` in `shopify.py`. Strip the CLI's progress lines: parse the last JSON object on stdout.
- [ ] **Step 6:** Run tests → 4 passed. Smoke: `python -m tools.catalogue.shopify` prints the shop name.
- [ ] **Step 7:** Commit `tools/catalogue`, `.shopifyignore`, `.gitignore` — "Add catalogue tool scaffold".

### Task 2: Read the price list

**Files:**

- Create: `tools/catalogue/pricelist.py`, `tools/catalogue/tests/test_pricelist.py`, `tools/catalogue/tests/fixtures/pricelist_min.xlsx` (built by `tests/fixtures/make_fixture.py`, 6 SKUs covering: ColorFill box, ColorFill tube same colour, TopSeal, a cleaner sold single+outer, an On-hold SKU, an AU-active SKU)

**Interfaces:**

- Produces:
  - `@dataclass(frozen=True) class Sku: part_no: str; supplier_code: str; category: str; description: str; dg: bool; unit_size: str; pack_qty: int; landed_nzd_unit: Decimal; wholesale_nzd_unit: Decimal | None; wholesale_nzd_outer: Decimal | None; retail_nzd_unit: Decimal | None; au_trade_aud_unit: Decimal | None; au_trade_aud_outer: Decimal | None; status_nz: str; status_au: str; outer_l_cm, outer_w_cm, outer_h_cm, outer_weight_kg: Decimal | None`
  - `@dataclass(frozen=True) class ShopifyRow: handle, title, variant_title, sku: str; part_no: str; units: int; current_price: Decimal; new_store_price: Decimal; nz_trade: Decimal; au_trade: Decimal | None; status_nz, status_au: str; flag: str | None`
  - `load_pricelist(path: Path) -> PriceList` with `.skus: dict[str, Sku]` (keyed by part_no as a string without `.0`), `.shopify_rows: list[ShopifyRow]`, `.settings: dict`.
- Columns are read by **header name** (row 4 on Products and Shopify prices), never by index.

- [ ] **Step 1: Failing tests:** `test_reads_skus_by_header` (fixture part no `71100961` → `pack_qty == 10`, `dg is True`, `status_au == "On hold"`); `test_part_no_is_string_without_decimal`; `test_blank_rows_skipped`; `test_missing_header_raises` (rename a header → `PriceListError` naming it).
- [ ] **Step 2:** Run → fail.
- [ ] **Step 3:** Implement `load_pricelist` with `openpyxl.load_workbook(path, data_only=True)`; Decimal from `str(value)`.
- [ ] **Step 4:** Run → pass. Then `test_real_file_counts`, skipped unless `UNIKA_PRICELIST` is set: 169 SKUs, 103 Shopify rows, NZ Active 143, AU Active 52.
- [ ] **Step 5:** Commit — "Read the IPS price list by header".

### Task 3: Build the desired catalogue

**Files:**

- Create: `tools/catalogue/model.py`, `tools/catalogue/colorfill.py`, `tools/catalogue/tests/test_model.py`, `tools/catalogue/tests/test_colorfill.py`

**Interfaces:**

- Consumes: `PriceList`, `Sku`, `ShopifyRow` (Task 2).
- Produces:
  - `@dataclass class VariantSpec: sku: str; options: tuple[str, ...]; store_price: Decimal; nz_trade: Decimal; au_trade: Decimal | None; units: int; weight_kg: Decimal | None; barcode: str | None; multipack_of: str | None  # component SKU when this variant is an outer bundle`
  - `@dataclass class ProductSpec: handle: str; title: str; vendor: str = "Unika"; product_type: str; option_names: tuple[str, ...]; variants: list[VariantSpec]; status: Literal["ACTIVE","DRAFT"]; markets: frozenset[Literal["nz","nz-trade","au-trade"]]; metafields: dict[str, str]; template_suffix: str | None; tags: tuple[str, ...]; redirect_from: tuple[str, ...]; category_gid: str; seo_title: str; seo_description: str`
  - SEO: `seo_title` ≤ 60 chars, `<Title> | Unika NZ`; `seo_description` ≤ 155 chars, built from category + unit size + (ColorFill) "colour-matched for <first two matching laminates>". `category_gid` from Shopify's standard product taxonomy, one mapping per sheet `Category` value in `model.CATEGORY_TAXONOMY` (look each up with the toolkit's admin docs search; test that every category in the real file has a mapping).
  - `build_catalogue(pl: PriceList, has_image: Callable[[str], bool]) -> list[ProductSpec]`
  - `colorfill.colour_key(code: str) -> str` (`"CB319"`/`"CF319"` → `"319"`); `colorfill.colour_products(pl) -> list[ProductSpec]`.
- Values pinned by the spec:
  - ColorFill handle `colorfill-<slug(colour name)>`, title `ColorFill – <Colour Title Case>`, options `("Format", "Pack")`, values `Tube 25g` / `Boxed kit 25g` × `Single` / `Outer of 9` (tube) / `Outer of 10` (box); template suffix `colorfill`; `redirect_from` = old `colorfill-tube-<…>` handle(s) incl. the two `-copy` handles.
  - Price rule: Single → `store_price = retail_nzd_unit`; Outer → `store_price = wholesale_nzd_outer`; NZ trade = units × `wholesale_nzd_unit`; AU trade = units × `au_trade_aud_unit` when `status_au == "Active"`, else `None`.
  - For **existing** variants, use `ShopifyRow.new_store_price / nz_trade / au_trade` verbatim (the sheet already applied its price basis).
  - Status: `status_nz == "Active"` and `has_image(handle)` → `ACTIVE`, else `DRAFT`. `markets`: `nz` + `nz-trade` if NZ Active; add `au-trade` if AU Active.
  - Weight: Outer = `outer_weight_kg`; Single = `outer_weight_kg / pack_qty` (3 dp).
  - Outer variants of items also sold as singles get `multipack_of = <single SKU>`.
  - Metafields (namespace `unika`): `ips_part_no`, `supplier_code`, `pack_qty`, `unit_size`, `dg` (`"true"/"false"`), `outer_dims_cm` (`"L×W×H"`).
  - `magic-eraser` → `DRAFT`, `redirect_from` handled as a redirect _to_ `/collections/cleaners` (Task 7).

- [ ] **Step 1: Failing tests (`test_colorfill.py`):** `test_pairs_box_and_tube_by_code_number` (CB319 + CF319 → one product, two formats); `test_same_name_different_code_stays_separate` (CF086 and CF319 both "STARDUST" → two products with distinct handles, the B&Q one titled from its CB description); `test_colour_with_one_format_has_one_format`; `test_old_tube_handle_and_copy_handles_redirect` (`colorfill-tube-grey-vellum` and `-copy` both in `redirect_from` of `colorfill-grey-vellum`); `test_41_colour_products_from_real_file` (skip without `UNIKA_PRICELIST`).
- [ ] **Step 2: Failing tests (`test_model.py`):** `test_existing_variant_uses_sheet_prices_verbatim` (`71100961-CB402` → 17.35 / 15.11 / None); `test_new_single_and_outer_prices`; `test_on_hold_is_draft`; `test_no_image_is_draft`; `test_au_active_adds_au_market`; `test_au_on_hold_has_no_au_price`; `test_outer_is_multipack_of_single`; `test_weights`.
- [ ] **Step 3:** Run both → fail.
- [ ] **Step 4:** Implement `colorfill.py` then `model.py`.
- [ ] **Step 5:** Run → pass. Real-file check: `python -m tools.catalogue.model --summary` prints product count, ACTIVE/DRAFT counts, and no SKU appears twice.
- [ ] **Step 6:** Commit — "Model the desired catalogue from the price list".

### Task 4: Images — map, generate, prepare

**Files:**

- Create: `tools/catalogue/images.py`, `tools/catalogue/tests/test_images.py`, `tools/catalogue/image_map.csv` (handle, drive_file_id, position, alt — reviewed by hand, committed)

**Interfaces:**

- Produces: `has_image(handle: str) -> bool` (reads `image_map.csv` + generated files); `swatch_png(hex: str, size: int = 2048) -> bytes`; `prepare(src: Path, dst: Path) -> Path` (square, white background, ≤2048px, JPEG q85, stripped EXIF); `alt_text(spec: ProductSpec, position: int) -> str`.
- Inputs: Drive folder "Unika Images" `168oHRy8X5ph4feuaq-pEJ0Kcp3S74VsJ` (downloaded via drive-nyro `download_file_content` into a fresh `tools/catalogue/out/drive/` dir); laminate hexes from metaobjects `laminates` → `reference.colorfill_code` / `colorfill_hex` (query via `gql`).
- New ColorFill colours: position 1 = shared pack shot `COLORFILL PRODUCT SHOT.jpg`; position 2 = generated swatch in the existing `- 2.jpg` style.

- [ ] **Step 1: Failing tests:** `test_swatch_is_solid_hex` (pixel at centre equals `#1a1a1a`); `test_prepare_squares_and_caps_size` (a 3000×1000 input → 2048×2048, white padding); `test_has_image_false_without_mapping`; `test_alt_text_names_colour_and_format`.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Run → pass.
- [ ] **Step 5:** Build `image_map.csv`: script proposes matches by normalised filename vs product title; every row is checked by eye against the thumbnail before commit. Unmatched new products are listed in `tools/catalogue/out/missing_images.csv`.
- [ ] **Step 6:** Write the IPS request as a **Gmail draft** (mail-nyro `create_draft`, to `eu.sales@ipsadhesives.com`), listing part no, supplier code and description of every row in `missing_images.csv`, asking for pack shots (≥2000px, white background) and EAN barcodes for all SKUs on the price list. Do not send.
- [ ] **Step 7:** Commit — "Map and generate product images".

### Task 5: Snapshot the store and diff

**Files:**

- Create: `tools/catalogue/store.py`, `tools/catalogue/diff.py`, `tools/catalogue/tests/test_diff.py`

**Interfaces:**

- Consumes: `gql`, `ProductSpec`.
- Produces: `fetch_store() -> StoreState` (products with variants, SKUs, prices, media count, status, template suffix; catalogs with price-list fixed prices; markets; locations; redirects); `diff(desired: list[ProductSpec], store: StoreState) -> ChangeSet` with lists `create_products`, `update_products`, `price_changes: list[PriceChange(sku, field, old, new)]`, `unknown_variants: list[str]`, `redirects_to_create`.

- [ ] **Step 1: Failing tests:** `test_unknown_live_variant_is_reported_not_touched`; `test_existing_sku_is_update_not_create`; `test_rerun_after_apply_is_empty` (diff of desired vs a store state built _from_ desired → empty `ChangeSet`); `test_price_equal_to_2dp_is_no_change` (17.345585 vs live 17.35 → no change).
- [ ] **Step 2:** Run → fail. **Step 3:** Implement (paginate with cursors; `first: 100`). **Step 4:** Run → pass.
- [ ] **Step 5:** Commit — "Diff the desired catalogue against the store".

### Task 6: Price report — owner gate

**Files:**

- Create: `tools/catalogue/report.py`, `tools/catalogue/tests/test_report.py`

**Interfaces:**

- Consumes: `ChangeSet`.
- Produces: `write_report(cs: ChangeSet, out: Path) -> Path` → `out/price_report.html` + `out/price_report.csv`: one row per existing variant (handle, variant, SKU, current, new store, Δ%, NZ trade, AU trade, flag) sorted by |Δ%| desc; a second table of every new product (title, SKU, status, markets, prices, image yes/no).

- [ ] **Step 1: Failing tests:** `test_sorted_by_abs_change`; `test_flags_from_sheet_shown` (the three sheet flags appear); `test_new_products_table_marks_missing_image`.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement (plain HTML table, no JS). **Step 4:** Run → pass.
- [ ] **Step 5:** Generate the report against the live store; publish it as a private artifact for the owner.
- [ ] **Step 6: OWNER GATE.** Stop. The owner approves the report (or edits the sheet and you regenerate). Record approval date in `tools/catalogue/README.md`. Tasks 7–10 may proceed (they change nothing customers see); Task 11 may not start without this.
- [ ] **Step 7:** Commit — "Price report for owner review".

### Task 7: Markets, catalogs, location, redirects (structure only)

**Files:**

- Create: `tools/catalogue/apply_markets.py`, `tools/catalogue/apply_redirects.py`, `tools/catalogue/tests/test_apply_markets.py`

**Interfaces:**

- Consumes: `gql`, `snapshot`, `StoreState`.
- Produces CLI: `python -m tools.catalogue.apply_markets [--apply]`, `python -m tools.catalogue.apply_redirects [--apply] [--only-staged]`.
- Target state (from the spec):
  - `new-zealand-trade` market: condition narrowed from all company locations to company locations in NZ. **Before** changing, list every existing company location and its country; abort if any non-NZ location exists.
  - Delete draft region market `australia`.
  - Create B2B market `au-trade` ("Australia (Trade)"), condition company locations in AU, currency AUD, **disabled**; catalog "Australia Trade" (slot 2) with an AUD price list, adjustment 0%.
  - NZ Trade price list adjustment → 0% **only in Task 11** (prices not yet fixed here).
  - Add location "Australia Warehouse" (address from owner; if not supplied, create with country AU only and flag it).
  - Redirects: built from every `ProductSpec.redirect_from` plus `magic-eraser → /collections/cleaners`, `colorfill-box → /collections/colorfill`. Created in Task 11 (`--only-staged` writes them to `out/redirects.csv` now).

- [ ] **Step 1: Failing tests:** `test_aborts_when_non_nz_company_location_exists`; `test_never_creates_third_catalog` (store state with 2 market catalogs + a request for another → raises); `test_au_market_created_disabled`; `test_rerun_creates_nothing` (state already at target → zero mutations planned).
- [ ] **Step 2:** Run → fail. **Step 3:** Implement; validate each mutation with the toolkit validator first. **Step 4:** Run → pass.
- [ ] **Step 5:** Dry run, read the planned mutations, then `--apply`. Verify with a read query: 3 markets (`nz` active, `new-zealand-trade` active with NZ condition, `au-trade` disabled), 2 market catalogs, 2 locations.
- [ ] **Step 6:** Commit — "Set up NZ/AU markets the Shopify way, AU off".

### Task 8: Load new products as Draft, with stock and multipacks

**Files:**

- Create: `tools/catalogue/apply_products.py`, `tools/catalogue/tests/test_apply_products.py`

**Interfaces:**

- Consumes: `ChangeSet.create_products`, `ProductSpec`, images from Task 4.
- Produces CLI: `python -m tools.catalogue.apply_products [--apply] [--limit N]`.
- Rules: every new product is created **DRAFT** regardless of its spec status (Task 11 publishes); uses `productSet` keyed by handle so reruns update rather than duplicate; inventory tracked, policy `DENY`, quantity 0 at Maungaturoto and AU locations unless `out/stock.csv` (owner-supplied: sku, location, qty) has a row; outer variants with `multipack_of` are created as Shopify Bundles multipacks of their single (install the Shopify Bundles app first — owner action, check `apps` before running); media uploaded via `stagedUploadsCreate` + `productSet` files with alt text; metafields per Task 3. ColorFill colour products are created here too (as Draft) — the old tube products and `colorfill-box` are **not** touched until Task 11.

- [ ] **Step 1: Failing tests (mocked `gql`):** `test_creates_as_draft_even_when_spec_active`; `test_rerun_uses_productset_by_handle_no_duplicate`; `test_outer_with_multipack_of_creates_bundle_component_qty_equals_pack`; `test_stock_csv_sets_quantity_else_zero`.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Run → pass.
- [ ] **Step 5:** `--apply --limit 1` on one cleaner; check it in admin (draft, images, metafields, weights, bundle). Then `--apply`.
- [ ] **Step 6:** Verify: `productsCount(query:"status:draft")` increased by the number of new specs; zero new ACTIVE products.
- [ ] **Step 7:** Commit — "Load new products as drafts".

### Task 9: Theme — ColorFill colour pages, matcher, order pad

**Files:**

- Create: `snippets/colorfill-siblings.liquid`, `snippets/colorfill-matches.liquid`
- Modify: `templates/product.colorfill.json` (add both blocks via a custom-liquid-free `@app`-less section block — add block types to `sections/main-product.liquid` schema), `snippets/variant-code-map.liquid` (accept `collection_handle` in place of `product_handles`), `sections/metaobject-datatable.liquid` (setting `orderable_collection`, default `colorfill`; keep `orderable_handles` as fallback), `snippets/colorfill-hex-map.liquid` (paginate laminates beyond 250), `sections/trade-order-pad.liquid` (hide `Single` variants when `customer.b2b?` and the current market handle is `au-trade`)
- Test: `scripts/preview.sh` checks below (the repo has no Liquid test harness)

**Interfaces:**

- Consumes: collection `colorfill` (Task 11 creates it; for dev, create it now as an unpublished smart collection `product_type = "ColorFill"`), metafield `unika.ips_part_no`, laminate metaobjects.
- Siblings: every product in `collections.colorfill`, swatch from `colorfill-hex-map` by the product's CF/CB code, current colour marked `aria-current="true"`, links are plain `<a>` to `product.url`.
- Matches: laminates whose `reference.colorfill_code` equals any variant's code; render as a list "Matches these laminates".

- [ ] **Step 1: Failing checks** (run against dev theme after `npm run push:dev`, using one draft colour product's preview URL):
  - `./scripts/preview.sh /products/colorfill-tavira | grep -c 'data-colorfill-sibling'` → expect 41 (FAIL now: 0).
  - `… | grep -c 'data-laminate-match'` → expect ≥1.
  - `./scripts/preview.sh /pages/colour-matcher | grep -o '"CF[0-9]*"' | sort -u | wc -l` → expect ≥41 codes in the map (FAIL now: ≤20 handles' worth).
  - `./scripts/preview.sh /pages/colour-matcher | grep -c 'data-hex'` → equals the laminate count (299).
- [ ] **Step 2:** Implement the snippets and setting changes; `npm run lint` clean.
- [ ] **Step 3:** `npm run push:dev`, rerun the checks → all pass. Screenshot desktop + mobile of a colour page for the owner.
- [ ] **Step 4:** Commit — "One page per ColorFill colour: siblings, matches, collection-based matcher".

### Task 10: Dev-theme review — owner gate

- [ ] **Step 1:** Send the owner the dev-theme links: one colour page, the ColorFill collection, the Colour Matcher, the order pad, plus the screenshots.
- [ ] **Step 2: OWNER GATE.** Owner confirms the dev theme. Record in `tools/catalogue/README.md`.

### Task 11: Go live (one watched window)

**Files:**

- Create: `tools/catalogue/apply_golive.py`, `tools/catalogue/tests/test_apply_golive.py`

**Interfaces:**

- Consumes: everything above; refuses to run unless README records both owner approvals (Tasks 6 and 10).
- Order of operations (each step snapshots, each step verifiable, stop on first error):
  1. Fixed prices: store prices on all variants; NZ Trade price list fixed prices for every NZ-active variant, then adjustment → 0%; AU Trade price list fixed AUD prices for AU-active variants; AU quantity rules on Single variants (minimum = increment = pack qty).
  2. Publish: ACTIVE-spec products → status ACTIVE, published to Online Store and to the catalogs matching `markets`.
  3. Old ColorFill: `colorfill-tube-*` (incl. `-copy`) and `colorfill-box` → DRAFT; `magic-eraser` → DRAFT.
  4. Redirects from `out/redirects.csv`.
  5. Theme: `git pull`, rebase, merge `feature/nz-au-catalogue` to `main` (deploys).
- [ ] **Step 1: Failing tests:** `test_refuses_without_both_approvals`; `test_au_quantity_rule_equals_pack_qty`; `test_old_colorfill_drafted_only_after_redirects_planned`; `test_stops_on_first_error`.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Run → pass.
- [ ] **Step 5:** In a window the owner chooses: dry run, then `--apply`.
- [ ] **Step 6: Verify live:**
  - every old handle from `out/redirects.csv`: `curl -sI https://unika.co.nz/products/<old>` → `301` to its target;
  - `/products/colorfill-tavira` → 200, 41 siblings;
  - a fresh diff (`python -m tools.catalogue.diff`) → empty except `unknown_variants`;
  - markets query → AU Trade still disabled.
- [ ] **Step 7:** Commit — "Go live: NZ/AU catalogue".

---

## After this plan (owner)

- Supply AU warehouse address and stock counts (`out/stock.csv`) before switching AU on.
- Send the IPS draft; when images/EANs arrive, rerun Tasks 4 and 8 (idempotent).
- Accountant: AU GST registration. Courier: Starshipit for AU.
- Switching AU on = enable `au-trade` market (one mutation), after the above.
