# Unika Site Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the whole unika.co.nz storefront the Trade pages' look and rebuild the home, range and product pages around restocking fast, on a new unpublished theme the owner approves before it goes live.

**Architecture:** Restyle the existing Dawn theme in place. One new stylesheet (`assets/unika.css`) holds the tokens and shared components and loads after `base.css`; Dawn's colour schemes, fonts and radii are reset in `config/settings_data.json`. New sections carry the new home page and the colour range page; existing sections (`header`, `footer`, `main-product`, cards, cart) are restyled and extended. Additive store data (five collections, five menus) is created by a dry-run-by-default Python tool in `tools/catalogue/`, like the catalogue tools.

**Tech Stack:** Shopify Liquid (Dawn), plain CSS, vanilla JS (no libraries), `node --test` for pure JS, Python 3 + pytest for the store-data tool, Shopify CLI.

**Spec:** `docs/superpowers/specs/2026-12-22-site-redesign-design.md`. Visual reference: the four files in `docs/superpowers/specs/2026-12-22-site-redesign-mockups/` (read their markup and inline styles for exact sizes, spacing and copy). Where a mock-up and the spec disagree, the spec wins.

## Global Constraints

- Branch `feature/site-redesign` only. Never checkout, merge, commit to or push `main`. No `git push` at all until Task 10.
- Theme pushes go only to the redesign theme: `shopify theme push -e redesign --nodelete`. Never `-e development` (theme `130931064929`), never `--live`, `--publish` or `--allow-live`.
- Store data: only the collections and menus in Task 2, through the Task 2 tool. Never edit the menus `main-menu`, `footer`, `resources-menu`, `about-menu`. No product, price, market or page changes.
- Money a trade or AU buyer can see uses `money_with_currency`. GST wording comes from `snippets/price-tax-note.liquid`, never a literal.
- AU trade buyer test lives in `snippets/au-trade-buyer.liquid` only; never repeat the condition inline.
- Colours come from the tokens in `assets/unika.css`: Ground `#FFFFFF`, Ink `#1A1C22`, Slate `#242833`, Surface `#F3F3F3`, Rule `#DCDDDF`, Muted `#444955` and `#555B66`, Unika red `#D6221A` (Add buttons and one short rule only), Stock green `#17703A`. No olive (`#A1A74B`, `#4A5427`) or cream (`#F9F9EC`) anywhere.
- Type: Montserrat 700/800 for headings, sentence case, never `text-transform: uppercase`. Source Sans for body at 17 px, line-height 1.45. Prices use `font-variant-numeric: tabular-nums`.
- Radius 6 px buttons and inputs, 8 px option cards, 10 px panels. Touch targets at least 44 px. Text contrast at least 4.5:1. Visible `:focus-visible`. Motion only for state the customer changed, and none under `prefers-reduced-motion: reduce`.
- No new JavaScript library. No Tailwind. No scroll-reveal animation.
- New CSS classes are prefixed `u-`. New Liquid uses double quotes; JS and CSS single quotes (`.prettierrc.json`).
- `shopify theme check` reports no new offences and `npx prettier --check` passes for every changed file.
- Every page must render with zero `Liquid error` on the redesign theme. Check with `npm run preview:redesign -- <path>`.

## Review Focus

Inputs the spec implies that are easy to miss. Each has a test in the task named.

1. **The `colorfill` collection has no visible products** (all 41 are Draft until the catalogue goes live). The home colour board and the range page must render without errors and without an empty grid: Task 5 and Task 6.
2. **A colour that comes in only one format** shows "Tube only" or "Kit only" and no Add button when the other format is selected: Task 6.
3. **An AU trade buyer** gets the Outer added, sees no NZ shipping message, and sees AUD via `money_with_currency`. This cannot be rendered without a B2B login, so each task that adds an Add button or a price states the Liquid branch and the reviewer reads it: Tasks 4, 5, 6, 7.
4. **A product with one variant and no options** (the jigs) still gets the price block, quantity, Add button and phone bar, with no empty option group: Task 7.
5. **The laminate search** with no match, with `&` or quotes in the text (for example "B&Q"), and when the data request fails. The field must never show raw HTML and must fall back to a link to the full colour matcher: Task 3 and Task 5.

---

### Task 1: Redesign theme, tokens, fonts and colour schemes

**Files:**

- Create: `assets/unika.css`
- Modify: `layout/theme.liquid` (load `unika.css` after `base.css`), `config/settings_data.json`, `shopify.theme.toml`, `package.json`, `.shopifyignore` (add `tests/*`)

**Interfaces:**

- Produces: `[environments.redesign]` in `shopify.theme.toml` with the new theme's id; npm scripts `push:redesign` (`shopify theme push -e redesign --nodelete`) and `preview:redesign` (`DEV_THEME_ID=<id> ./scripts/preview.sh`).
- Produces: CSS custom properties on `:root` in `assets/unika.css`: `--u-ground`, `--u-ink`, `--u-slate`, `--u-surface`, `--u-rule`, `--u-muted`, `--u-muted-2`, `--u-red`, `--u-green`, `--u-radius-s` (6px), `--u-radius-m` (8px), `--u-radius-l` (10px). Utility classes `u-wrap` (max-width 1240px, 32px side padding, 16px under 750px), `u-button` (Ink, filled), `u-button--outline`, `u-button--add` (Unika red), `u-input`.

- [ ] **Step 1:** Create the theme: `shopify theme push --unpublished --theme "Unika redesign" --store unika-nz.myshopify.com --json`. Record the id in `shopify.theme.toml` under `[environments.redesign]` and add the two npm scripts.
- [ ] **Step 2: Failing check.** `npm run preview:redesign -- / | grep -c 'unika.css'` prints `0`.
- [ ] **Step 3:** Write `assets/unika.css` with the tokens and utilities above, plus global overrides: headings Montserrat with `text-transform: none`; body 17px/1.45; `.button` and inputs to the radii and 2px Ink border; the product buy button and every "add to cart" button take `u-button--add`. Load it in `layout/theme.liquid` directly after `base.css`.
- [ ] **Step 4:** In `config/settings_data.json` (`current`): `type_header_font` `montserrat_n7`, `type_body_font` `source_sans_pro_n4` (confirm both handles exist in Shopify's font library by a successful push; if Source Sans Pro is refused, self-host Source Sans 3 woff2 in `assets/` with `font-display: swap`), `buttons_radius` 6, `inputs_radius` 6, `card_corner_radius` 10, `animations_reveal_on_scroll` false, `animations_hover_elements` "none". Recolour the schemes by id so templates need no edits: every scheme keeps its id; `scheme-1` and `scheme-e316f971…` Ground/Ink with Ink button; `scheme-2` and `scheme-ecc84250…` (was cream) Surface/Ink with Ink button; `scheme-3`, `scheme-4`, `scheme-fd1c7669…` and `scheme-b489dc64…` (were olive) Slate with white text and white button; `scheme-5` and `scheme-b751e485…` unchanged in role but no olive. `card_color_scheme` stays pointing at a Ground/Ink scheme.
- [ ] **Step 5:** Push. Verify: `npm run preview:redesign -- / | grep -c 'unika.css'` is `1`; `grep -ci 'a1a74b\|f9f9ec\|4a5427'` over the same output is `0`; `grep -c 'Liquid error'` is `0` for `/`, `/collections/all`, `/products/topseal-cartridge-anthracite`, `/pages/trade`, `/pages/colour-matcher`, `/cart`.
- [ ] **Step 6:** Screenshot `/` and `/products/topseal-cartridge-anthracite` at 1440 and 390 wide from the redesign theme into `/Users/ashtoncochrane/Git/unika/.playwright-mcp/redesign/task-1-*.jpg` (open `https://unika.co.nz/?preview_theme_id=<id>` first so the preview cookie is set). List the paths in the report.
- [ ] **Step 7:** `shopify theme check` and prettier on changed files. Commit.

### Task 2: Store data — product-line collections and menus

**Files:**

- Create: `tools/catalogue/apply_storefront.py`, `tools/catalogue/tests/test_apply_storefront.py`

**Interfaces:**

- Consumes: `tools/catalogue/shopify.py` (`gql`, `snapshot`, `snapshot_name`), the dry-run/`--apply` pattern of `tools/catalogue/apply_markets.py`.
- Produces: smart collections published to the Online Store, handles `topseal`, `mitrebond`, `bolts-and-rods`, `jigs`, `cleaners`. Menus with handles `header-products`, `header-tools`, `footer-shop`, `footer-trade`, `footer-help`. Template suffixes are **not** set here (the live theme has no such templates); previews use `?view=colorfill` and `?view=topseal`, and Task 10 sets the suffixes.
- Produces: `plan(state) -> list[Step]` (pure) and `main()` with `--apply`.

- [ ] **Step 1:** Read the live facts first (read-only queries): every product's `productType` including Draft products, existing collections, existing menus, and the handles of the pages for the colour matcher, order pad, technical documents, trade, trade application, shipping, returns and contact. Choose each collection's rule from the real product types (expected: `TYPE EQUALS TopSeal`; `MitreBond`; `Bolts` or `Worktop Rods`, applied disjunctively; `Jigs`; `Cleaner`). Report the rule and member count for each.
- [ ] **Step 2: Failing tests** in `test_apply_storefront.py` with a mocked `gql`: `test_plans_five_collections_and_five_menus_on_empty_state`; `test_plans_nothing_when_all_exist` (rerun is a no-op); `test_never_plans_a_change_to_protected_menus` (assert no step names `main-menu`, `footer`, `resources-menu`, `about-menu`); `test_apply_snapshots_before_first_mutation`; `test_apply_stops_on_first_error`.
- [ ] **Step 3:** Implement. Menu contents:
  - `header-products`: ColorFill `/collections/colorfill`, TopSeal `/collections/topseal`, MitreBond `/collections/mitrebond`, Bolts and rods `/collections/bolts-and-rods`, Jigs `/collections/jigs`, Cleaners `/collections/cleaners`.
  - `header-tools`: Colour matcher, Quick order pad, Technical documents (page URLs from Step 1).
  - `footer-shop`: the six product lines. `footer-trade`: Apply for an account, Quick order pad, Your orders and invoices (`/account`). `footer-help`: Colour matcher, Technical documents, Shipping, Returns.
  - A `cleaners` collection may already be a redirect target (`/collections/cleaners`); if a collection with a wanted handle exists, leave it and report it.
- [ ] **Step 4:** Validate each mutation with the Shopify AI Toolkit validator (`--api admin --version 2026-10`, no user-prompt or session flags). Run the dry run, save its output to `tools/catalogue/out/storefront_plan.txt`, then `--apply`. Verify by read query: five collections with member counts and five menus. A second dry run plans nothing. Confirm the live `/collections/topseal` and `/collections/all` still return 200.
- [ ] **Step 5:** `pytest tools/catalogue -q` passes. Commit.

### Task 3: Colour chip, colour data and pure JS helpers

**Files:**

- Create: `snippets/colour-chip.liquid`, `snippets/topseal-hex-map.liquid`, `sections/laminate-data.liquid`, `assets/unika-colour.js`, `tests/js/unika-colour.test.mjs`
- Modify: `assets/unika.css` (`.u-chip`), `package.json` (script `test:js`: `node --test tests/js/`)

**Interfaces:**

- Produces: `{% render 'colour-chip', hex: '#D2D0C6', label: 'Light Stone CF436', ring: false %}` outputs `<span class="u-chip" style="--chip: #D2D0C6" role="img" aria-label="…">` (with `aria-hidden="true"` and no role when `label` is blank; class `u-chip--ring` when `ring`). `.u-chip` is a 3:4 block that fills its container's width, radius 5px, an inner 1px outline, and a punched hole at the top (see `.chip` in `Main.dc.html`).
- Produces: `topseal-hex-map` mirroring `colorfill-hex-map` (same output shape, keyed by TopSeal code, from the `laminates` metaobjects' `topseal_code` / `topseal_hex`). Read `snippets/colorfill-hex-map.liquid` first and match it.
- Produces: `GET /?section_id=laminate-data` returns the section HTML containing `<script type="application/json" id="LaminateData">` with one object per laminate: `{"n": name, "r": range, "c": code, "f": finish, "cf": colorfill_code, "cfh": colorfill_hex, "ts": topseal_code}`. Every laminate must be present (compare the array length with `shop.metaobjects.laminates.values_count`, which the section also emits as `data-count`).
- Produces in `assets/unika-colour.js` (plain script, also `module.exports` when `module` exists):
  - `colourFamily(hex: string): 'white' | 'grey' | 'oak' | 'dark'` where `l = (r + g + b) / 765`; `l > 0.84` is white; `l < 0.42` is dark; otherwise `r - b > 22` is oak, else grey.
  - `matchLaminates(rows: object[], query: string, limit: number): object[]` — case-insensitive substring match of the trimmed query against `n`, `r` and `c` joined by spaces; a blank query returns the first `limit` rows whose `stocked` is true; never more than `limit`.
  - `escapeText(value: string): string` escaping `& < > " '`.

- [ ] **Step 1: Failing tests** (`npm run test:js` fails with module not found):

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { colourFamily, matchLaminates, escapeText } = createRequire(import.meta.url)('../../assets/unika-colour.js');

test('colour families from real ColorFill hexes', () => {
  assert.equal(colourFamily('#F6F7F4'), 'white'); // Polar White
  assert.equal(colourFamily('#3D3D3D'), 'dark'); // Black
  assert.equal(colourFamily('#63514A'), 'dark'); // Walnut
  assert.equal(colourFamily('#B18E6C'), 'oak'); // Oak Woodmix
  assert.equal(colourFamily('#D6C5AE'), 'oak'); // Sandstone
  assert.equal(colourFamily('#A3A29E'), 'grey'); // Grey Dust
  assert.equal(colourFamily('#60707C'), 'grey'); // Midnight
  assert.equal(colourFamily('#d2d0c6'), 'grey'); // lower case accepted
});

const rows = [
  { n: 'White Cement', r: 'Formica', c: '1027', stocked: true },
  { n: 'Light Concrete', r: 'Egger', c: 'F274', stocked: false },
  { n: 'Dark Concrete', r: 'Egger', c: 'F279', stocked: true },
  { n: 'B&Q Stardust', r: 'Duropal', c: 'R1', stocked: true },
];
test('matches name, range and code, case-insensitively', () => {
  assert.deepEqual(
    matchLaminates(rows, ' concrete ', 3).map((r) => r.c),
    ['F274', 'F279'],
  );
  assert.deepEqual(
    matchLaminates(rows, 'egger', 1).map((r) => r.c),
    ['F274'],
  );
  assert.deepEqual(
    matchLaminates(rows, 'f279', 3).map((r) => r.c),
    ['F279'],
  );
  assert.deepEqual(
    matchLaminates(rows, 'b&q', 3).map((r) => r.c),
    ['R1'],
  );
  assert.deepEqual(matchLaminates(rows, 'zzz', 3), []);
});
test('blank query returns stocked rows only, up to the limit', () => {
  assert.deepEqual(
    matchLaminates(rows, '', 2).map((r) => r.c),
    ['1027', 'F279'],
  );
});
test('escapes text for HTML', () => {
  assert.equal(escapeText(`B&Q <"'>`), 'B&amp;Q &lt;&quot;&#39;&gt;');
});
```

- [ ] **Step 2:** Implement `assets/unika-colour.js`. `npm run test:js` passes.
- [ ] **Step 3:** Implement the chip snippet and CSS, `topseal-hex-map`, and `sections/laminate-data.liquid`. The laminate list is 299 entries against a documented `paginate` maximum of 250; the existing matcher uses `paginate … by 300`. Use whatever returns every entry and say which.
- [ ] **Step 4:** Push. Verify: `npm run preview:redesign -- '/?section_id=laminate-data'` parses as JSON inside `#LaminateData`, its length equals `data-count`, and `grep -c 'Liquid error'` is `0`.
- [ ] **Step 5:** theme check, prettier, commit.

### Task 4: Header and footer

**Files:**

- Modify: `sections/header.liquid`, `sections/footer.liquid`, `sections/header-group.json`, `sections/footer-group.json`, `sections/announcement-bar.liquid`, `snippets/header-drawer.liquid`, `assets/unika.css`
- Create: `assets/unika-logo.png` (from `docs/superpowers/specs/2026-12-22-site-redesign-mockups/logo-no-tagline@2516w.png`, resized to 864px wide)

**Interfaces:**

- Consumes: menus `header-products`, `header-tools`, `footer-shop`, `footer-trade`, `footer-help` (Task 2); `au-trade-buyer`; `price-tax-note`'s market logic for the GST basis line.
- Produces: header markers `data-u-header`, `data-u-nav-products`, `data-u-nav-tools`; footer marker `data-u-footer`.

- [ ] **Step 1: Failing check.** `npm run preview:redesign -- / | grep -c 'data-u-nav-products'` is `0`.
- [ ] **Step 2:** Build the header as in `Main.dc.html` and the spec's "Header and navigation": utility bar; logo (216px wide, the new file); always-visible predictive search field with placeholder "Search a product, colour or code, like CF436"; "Trade log in" for guests and the account link when signed in; cart with count; nav row with the two menus, "Quick order pad" in Unika red. Phone (`ColourPhone.dc.html`): logo 150px, search icon, cart with count badge, menu button; the drawer lists both menus in order. Header stays sticky. The existing trade context bar stays and takes the tokens.
- [ ] **Step 3:** The utility bar's shipping message stays the announcement block's text setting, and renders only when `localization.country.iso_code == 'NZ'`. The right-hand GST line uses the same market logic as `price-tax-note` (extract a shared snippet if it helps; do not duplicate the condition).
- [ ] **Step 4:** Build the footer as in `Main.dc.html`: Slate, columns from the three footer menus, a Contact column that renders only when the section's `contact_phone` or `contact_email` setting is filled (both blank by default), the line "Unika products are distributed in New Zealand and Australia by Engage Connect Limited.", payment icons kept.
- [ ] **Step 5:** Push. Verify on `/`, `/collections/all`, `/pages/trade`: markers present once each, `Liquid error` count `0`, the text "Beauty Craft" count `0` in the header and footer, the six product-line links present. Screenshots at 1440 and 390 (menu closed and open) into `.playwright-mcp/redesign/task-4-*.jpg`.
- [ ] **Step 6:** theme check, prettier, commit.

### Task 5: Home page

**Files:**

- Create: `sections/home-matcher.liquid`, `sections/home-product-lines.liquid`, `sections/home-trade-band.liquid`, `assets/home-matcher.js`
- Modify: `templates/index.json`, `assets/unika.css`

**Interfaces:**

- Consumes: `colour-chip`, `colorfill-hex-map`, `variant-code-map` (collection path), `au-trade-buyer`, `/?section_id=laminate-data`, `matchLaminates` and `escapeText`, the add-to-cart behaviour of `assets/colour-matcher-cart.js` (reuse it; do not write a second cart client).
- Produces: `templates/index.json` with exactly `home-matcher`, `home-product-lines`, `home-trade-band`.

- [ ] **Step 1: Failing check.** `npm run preview:redesign -- / | grep -c 'data-u-matcher'` is `0`.
- [ ] **Step 2:** `home-matcher` per `Main.dc.html` and the spec. The laminate data is fetched on the field's first focus, not rendered into the page. A result row: chip, name, range and code, ColorFill code, TopSeal code, then **Add** when the ColorFill code is in the variant map, otherwise the text "Not stocked". Add adds the variant the map gives (the map already picks Single, or Outer for AU trade). No match: "No laminate matches that. Check the spelling, or open the full matcher to browse by brand." Request fails or JS is off: the field's form submits to the colour matcher page. All result text goes through `escapeText` or `textContent`.
- [ ] **Step 3:** The colour board lists every product of the `colorfill` collection as a chip linking to its page, labelled with its CF code, under the heading "N ColorFill colours in stock" with N from the collection. **When the collection has no visible products the whole board panel is omitted and the hero's left column takes the full width** (this is the state today).
- [ ] **Step 4:** `home-product-lines`: six blocks (collection, one-line description, image); each tile shows the collection's first product image unless an image is set, the name, the line, and "From" the lowest price in the collection via `money_with_currency` with the tax note. A block whose collection is missing or empty is skipped. Use the mock-up's six descriptions as defaults.
- [ ] **Step 5:** `home-trade-band` per the mock-up. Guests: "Apply for an account" and "Log in". When `customer.b2b?`: "Quick order pad" and "Your orders and invoices".
- [ ] **Step 6:** Push. Verify: `data-u-matcher` once; `Liquid error` `0`; the home HTML does not contain a laminate name that only appears in the data (for example `grep -c 'Terrazzo Grande'` is `0`); with the browser, typing "concrete" shows result rows and an unstocked one reads "Not stocked"; typing "zzzz" shows the no-match line. Screenshots at 1440 and 390 into `.playwright-mcp/redesign/task-5-*.jpg`.
- [ ] **Step 7:** theme check, prettier, commit.

### Task 6: Colour range pages and collection cards

**Files:**

- Create: `sections/colour-range.liquid`, `assets/colour-range.js`, `templates/collection.colorfill.json`, `templates/collection.topseal.json`
- Modify: `snippets/card-product.liquid`, `sections/collection-tag-filter.liquid`, `sections/main-collection-product-grid.liquid`, `assets/unika.css`

**Interfaces:**

- Consumes: `colour-chip`, `colorfill-hex-map`, `topseal-hex-map`, `au-trade-buyer`, `colourFamily`, `colour-matcher-cart.js`.
- Produces: section `colour-range` with settings `line` (`colorfill` | `topseal`) and `show_format_switch` (boolean). Each cell is `<li data-u-colour data-name data-code data-hex>` carrying, per format, the variant id to add and its price.

- [ ] **Step 1: Failing check.** `npm run preview:redesign -- '/collections/topseal?view=topseal' | grep -c 'data-u-colour'` is `0`.
- [ ] **Step 2:** Build the section per `Range.dc.html` and the spec's "ColorFill range": title, description, order-pad link, control bar (text filter, colour-family buttons, format switch when enabled), chip grid (8 / 4 / 3 columns), Slate cart bar with the whole cart's count and subtotal. The line above the grid states the price and pack of the variant Add will add.
- [ ] **Step 3:** Which variant Add uses: the chosen format's Single, or its Outer when `au-trade-buyer` is true, chosen by option value as `snippets/variant-code-map-entries.liquid` does. A colour with no variant in the chosen format shows "Tube only" or "Kit only" in place of the button and is not counted in the line above the grid. After adding, the button reads "N in cart, add" in the outlined style, where N counts that variant only.
- [ ] **Step 4:** When the collection has no visible products (ColorFill today), render the title, description and the sentence "These colours are being added. Use the colour matcher to find yours." with a link, and no control bar, grid or cart bar.
- [ ] **Step 5:** Restyle the standard grid: cards with a Rule border on Ground, photo, name, pack sizes, "From $X" with the tax note, quick add as `u-button--add`; tag-filter buttons become outlined pills.
- [ ] **Step 6:** Push. Verify on `/collections/topseal?view=topseal` (active products): `data-u-colour` count equals the collection's product count; filter buttons and text filter work in the browser; adding one colour updates its button and the cart bar. Verify `/collections/colorfill?view=colorfill` shows the empty-state sentence and `Liquid error` `0`. Verify `/collections/benchtop-care` renders restyled cards. Screenshots at 1440 and 390 into `.playwright-mcp/redesign/task-6-*.jpg`. Empty the test cart afterwards.
- [ ] **Step 7:** theme check, prettier, commit.

### Task 7: Product pages

**Files:**

- Modify: `sections/main-product.liquid`, `snippets/product-variant-picker.liquid`, `snippets/product-variant-options.liquid`, `snippets/buy-buttons.liquid`, `snippets/price.liquid`, `snippets/colorfill-siblings.liquid`, `snippets/colorfill-matches.liquid`, `templates/product.colorfill.json`, `assets/unika.css`
- Create: `assets/product-buy-bar.js` (running total and the phone bar), `snippets/colorfill-topseal-link.liquid`

**Interfaces:**

- Consumes: `colour-chip`, hex maps, `price-tax-note`, `au-trade-buyer`.
- Produces: markers `data-u-price-block`, `data-u-option-card`, `data-u-buy-bar`.

- [ ] **Step 1: Failing check.** `npm run preview:redesign -- /products/topseal-cartridge-anthracite | grep -c 'data-u-option-card'` is `0`.
- [ ] **Step 2:** Shared layout per `Colour.dc.html` and the spec's "Product pages": sentence-case title; price block (large price, `price-tax-note` beside it, stock line; **no second GST figure**); option values as cards, a pack card showing its price and, for a multipack, the per-unit price ("$11.65 each, sealed carton") computed from the variant price and its pack quantity; quantity stepper and Add button showing the running total via `money_with_currency` formatting from the shop's money format; guests get "Have a trade account? Log in to see your pricing."; technical documents and shipping as plain links; description below. Existing blocks in every `product.*.json` template keep working.
- [ ] **Step 3:** Phone (under 750px, `ColourPhone.dc.html`): quantity and Add sit in a bar fixed to the bottom of the screen with `padding-bottom: env(safe-area-inset-bottom)`; the page gets matching bottom padding so the footer is not covered.
- [ ] **Step 4:** A product with one variant and no options renders no option group and still gets the price block, quantity, Add and phone bar.
- [ ] **Step 5:** ColorFill colour pages: the gallery leads with a large chip carrying the colour name and code, photos follow as thumbnails; "Matches these laminates" as a plain list (name, finish, range, code); a link card to the matching TopSeal product when the laminate data gives one and that product exists; "Other ColorFill colours" as a chip row with the current colour ringed.
- [ ] **Step 6:** Push. Verify `/products/topseal-cartridge-anthracite` (two options), `/products/universal-worktop-jig` (one variant) and `/products/colorfill-box` (22 variants): markers present, `Liquid error` `0`, selecting a pack updates price and total in the browser, add to cart works. For a Draft colour page, fetch the product's `onlineStorePreviewUrl` (Admin API) for `colorfill-light-stone` and open it with `&preview_theme_id=<id>`; if Shopify will not render a Draft product on an unpublished theme, say so in the report and verify the colour-page blocks by reading. Screenshots at 1440 and 390 into `.playwright-mcp/redesign/task-7-*.jpg`. Empty the test cart afterwards.
- [ ] **Step 7:** theme check, prettier, commit.

### Task 8: Cart, colour matcher, trade pages and the sweep

**Files:**

- Modify: `sections/main-cart-items.liquid`, `sections/main-cart-footer.liquid`, `snippets/cart-notification.liquid`, `sections/metaobject-datatable.liquid`, `assets/trade.css`, `assets/trade-order-pad.css`, `assets/colour-matcher-cart.css`, `assets/unika.css`, and any section a sweep finds still off-token

- [ ] **Step 1:** Cart page and notification: line items as a clean table, subtotal with the tax note, checkout as `u-button--add`. Behaviour unchanged.
- [ ] **Step 2:** Colour matcher: hex cells become `colour-chip`; the search field takes `u-input`. No layout change.
- [ ] **Step 3:** Trade hub, order pad, trade application: replace `--trade-red` with `var(--u-red)` and remove their `text-transform: uppercase`. No layout change.
- [ ] **Step 4: Sweep.** For each of `/search?q=colorfill`, `/404`, `/pages/contact`, `/pages/technical-documents`, `/pages/about-colorfill`, `/account/login`, `/collections`, `/cart`: `Liquid error` `0`, no olive or cream hex in the page's inline styles, headings not uppercase. `grep -rn 'a1a74b\|f9f9ec\|4a5427' assets sections snippets templates config` returns nothing. `grep -rn 'text-transform: uppercase' assets` returns only lines in Dawn files that `unika.css` overrides; list them in the report.
- [ ] **Step 5:** Push, screenshots of cart, colour matcher, trade and order pad at 1440 and 390 into `.playwright-mcp/redesign/task-8-*.jpg`. theme check, prettier, commit.

### Task 9: QA and the owner gate

- [ ] **Step 1:** On the redesign theme, at 1440 and 390: home, a product-line collection, the TopSeal range, three product pages, cart, colour matcher, trade, order pad. For each: no horizontal scroll at 390; every button and link at least 44px tall; keyboard focus visible on the first five tab stops; text contrast spot-checked against the tokens.
- [ ] **Step 2:** Compare page weight with the live theme for `/` and a product page (HTML bytes and count of render-blocking stylesheets). Report both; the redesign must not be heavier in HTML bytes on `/`.
- [ ] **Step 3:** Send the owner the preview link (`https://unika-nz.myshopify.com/?preview_theme_id=<id>`), the list of pages to check, and what cannot be seen until the catalogue goes live (ColorFill range and colour pages).
- [ ] **Step 4: OWNER GATE.** The owner approves the redesign theme. Record the date in `tools/catalogue/README.md`.

### Task 10: Go live (only after the catalogue is live and the owner has approved Task 9)

- [ ] **Step 1:** Confirm the catalogue go-live is complete (its Task 11) and `feature/nz-au-catalogue` is merged to `main`.
- [ ] **Step 2:** `git fetch && git pull` on `main`; rebase `feature/site-redesign` onto it; resolve `config/settings_data.json` and template JSON conflicts in favour of the redesign's values while keeping any content the owner edited in the theme editor since. Push the rebased branch to the redesign theme and repeat the Task 8 sweep and the ColorFill range and colour-page checks, now with real products.
- [ ] **Step 3:** With the owner's go-ahead for that moment, merge to `main` (this deploys), then set `templateSuffix` `colorfill` on collection `colorfill` and `topseal` on collection `topseal` (snapshot first). Verify the live home, range, product and cart pages: `Liquid error` `0`, header markers present.
