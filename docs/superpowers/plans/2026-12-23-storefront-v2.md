# Storefront v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the home page, the ColorFill and TopSeal range pages and the ColorFill colour page to the owner's five design images, with a pointer-driven swatch fan as the home hero.

**Architecture:** Dawn-based Shopify theme. Shared pieces first (swatch card, trust strip, footer, tax wording), then the fan as a self-contained custom element driven by one spring, then each page. All work on `feature/storefront-v2`, pushed only to the unpublished test theme, live after the owner reviews.

**Tech Stack:** Liquid, CSS (tokens in `assets/unika.css`), vanilla JS custom elements, `node --test` for pure functions.

**Spec:** `docs/superpowers/specs/2026-12-23-storefront-v2-design.md` (mock-ups in `docs/superpowers/specs/2026-12-23-storefront-v2-mockups/`). Every task's requirements are the named spec sections, read in full; the plan does not repeat their copy.

## Global Constraints

- Branch `feature/storefront-v2` only; never touch `main`; no `git push` until Task 9.
- Theme pushes only with `npm run push:redesign` (test theme 159087296609).
- No store data changes.
- Money through `money_with_currency`; GST wording only from `snippets/price-tax-note.liquid`; no hard-coded currency, country or tax rate in code.
- AU trade buyers add Outers only, on every surface (`snippets/au-trade-buyer.liquid`).
- Tokens from `assets/unika.css`; no `text-transform: uppercase`; no dash characters in new visitor copy; 44 px targets; visible focus on Ground, Surface and Slate; contrast 4.5:1.
- Motion: transform and opacity only; nothing under `prefers-reduced-motion: reduce`; only the fan moves unprompted, once.
- No bracketed placeholder text can render.
- A `u-` class defined in a section stylesheet must not also exist in `assets/unika.css`.
- Every add updates the header count, cannot double-add, and explains a refusal.
- `shopify theme check` (8 warnings baseline), `npx prettier --check .`, `npm run test:js` all pass; 0 `Liquid error` on every touched page.

## Review Focus

1. A still pointer over the fan after a colour change must not trigger further changes (runaway).
2. A colour in the fan or a "Try" pill that goes out of stock or stops matching: the page must still render sensibly (fallback front colour, pill omitted).
3. Every colour sold out, or none: in-stock strip, range headings and the due-back band must read correctly at 0 and at all.
4. A colour page whose colour has no hex, no laminate matches, no documents or no TopSeal match.
5. A B2B AU buyer on each new Add (fan bar, plus buttons, closest colours): Outer only.

---

### Task 1: Shared pieces

**Spec sections:** Tokens and type; Shared components (Swatch card, Trust strip, Footer).

**Files:**

- Create: `snippets/swatch-card.liquid`, `sections/trust-strip.liquid`
- Modify: `assets/unika.css`, `snippets/colour-chip.liquid`, `snippets/price-tax-note.liquid`, `sections/header.liquid`, `sections/footer.liquid`, `sections/footer-group.json`, `templates/index.json`, every `templates/product*.json` whose main section is enabled (add the trust strip as the last section)
- Test: `tests/js/unika-colour.test.mjs`

**Interfaces:**

- Produces: `{% render 'swatch-card', hex:, name:, code:, size: 'lg'|'md'|'sm', label: true|false, on: 'ground'|'slate'|'surface' %}`; CSS classes `u-swatch`, `u-swatch--lg|md|sm`, `u-swatch__hole`, `u-swatch__label`; custom property `--swatch` for the colour and `--swatch-w` for the width.
- Produces: `{% render 'price-tax-note', form: 'line'|'sentence'|'short' %}`: `line` "Excluding GST, added at checkout", `sentence` "Prices exclude GST, which is added at checkout", `short` "excluding GST"; the including-GST market gets the matching three. Existing callers keep working.
- Produces: `window.UnikaColour.labelTone(hex)` returning `'ink'` or `'white'` (pure, tested), used by the fan and any JS-built card; the Liquid snippet computes the same in Liquid or takes it from a data attribute set by a tiny inline script-free rule (choose one, state it in the report).
- Produces: section `trust-strip` with block type `item` (settings `icon`, `title`, `text`); the truck block's title and text are also read by Task 6 through `sections['…']` is not possible across templates, so the dispatch promise is ALSO a theme setting `settings.u_dispatch_promise` and `settings.u_dispatch_detail` (`config/settings_schema.json`), which the truck item falls back to when its own title is blank. Phone hours likewise: `settings.u_phone_hours`.

- [ ] **Step 1:** Write failing tests for `labelTone` (white on `#3d3d3d`, ink on `#e8e4da`, ink for a blank or malformed hex). Run `npm run test:js`; expect the new tests to fail.
- [ ] **Step 2:** Implement `labelTone`; tests pass.
- [ ] **Step 3:** Build the swatch card snippet and styles; add the sheen to `colour-chip`.
- [ ] **Step 4:** Tax note forms and new wording; check every caller renders (`grep -rn "price-tax-note"`).
- [ ] **Step 5:** Header search border and placeholder; footer rebuilt on Ground per the spec; theme settings for dispatch promise, dispatch detail and phone hours (all blank by default).
- [ ] **Step 6:** Trust strip section with the four default blocks; add to `templates/index.json` after the first section and to the product templates.
- [ ] **Step 7:** Push to the test theme; check home, a colour page, a TopSeal page, cart, contact and the trade page at 1440 and 390 for 0 `Liquid error`, the footer, the trust strip (three items showing, no brackets, no empty first item), tax note wording. Screenshots.
- [ ] **Step 8:** Full checks, commit.

### Task 2: The swatch fan

**Spec sections:** Home, "The swatch fan" (all of it), and the hero's right column.

**Files:**

- Create: `assets/swatch-fan.js`, `snippets/swatch-fan.liquid`, `tests/js/swatch-fan.test.mjs`
- Modify: `sections/home-matcher.liquid` (render the fan in a right column; the left column keeps today's content until Task 3), `assets/unika.css` or the section stylesheet for fan styles (prefix `u-fan`)

**Interfaces:**

- Consumes: `swatch-card` (Task 1); the variant choice and add path used by the home result rows (`assets/colour-matcher-cart.js`, `snippets/variant-code-map*.liquid`, `window.UnikaColour` refusal classifier).
- Produces: custom element `<swatch-fan>` with method `showCode(code)` (brings that colour to the front if present; returns whether it was) and event `swatch-fan:change` (`detail.code`) fired when a change settles. Task 3 calls `showCode` from result rows.
- Produces (pure, exported for node tests): `wrapOffset(i, position, n)`, `cardState(d, opts)` → `{ rotate, depth, shade, opacity, labelOpacity }`, `shortestTarget(position, index, n)`, `springStep(state, target, dt, opts)` → `{ x, v, atRest }`, `hoverIntent` (a small state machine: `enter`, `move`, `leave`, `changed` → whether to fire).

- [ ] **Step 1:** Write failing tests: `wrapOffset` wraps to the shortest signed distance for odd and even `n`; `cardState(0)` is upright, front, full label; `cardState(±5)` is ±55° and visible, `cardState(±6)` opacity 0; state is continuous (no jump larger than one step's worth between `d` and `d + 0.01` anywhere in −n/2..n/2); `shortestTarget` goes the short way round; `springStep` converges to the target within 900 ms of simulated time for a 5-step move, never overshoots by more than 2% of the distance, and is frame-rate independent (same end state within 0.5% at 60 Hz and 120 Hz steps); `hoverIntent` fires after 90 ms of rest, does not fire while the pointer moves more than 6 px, and does not fire again after `changed` until the pointer has moved 8 px.
- [ ] **Step 2:** Implement the pure functions until the tests pass.
- [ ] **Step 3:** Build the Liquid (server-rendered resting state, no-JS fallback, selected-colour bar, arrows) and the custom element (one rAF loop, IntersectionObserver and visibility pause, pointer, touch drag, keyboard, live region, reduced motion, load opening).
- [ ] **Step 4:** Wire Add in the bar to the shared add path (AU Outer rule, header count, refusal text in the bar, no double add).
- [ ] **Step 5:** Measure on the test theme in the browser: record frame intervals with `requestAnimationFrame` during (a) the opening, (b) ten arrow steps in a row, (c) a five-step hover change, (d) retargeting mid-flight. Report median and 95th percentile frame time and the count of frames over 20 ms; confirm with the Performance API or a `PerformanceObserver` for `layout-shift` and long tasks that the fan causes no layout shift and no long task. Confirm in DevTools-equivalent terms (computed styles) that only `transform` and `opacity` change per frame. Confirm the loop stops at rest (no rAF callbacks 1 s after settling).
- [ ] **Step 6:** Behaviour checks in the browser at 1440 and 390: runaway test (hover a side card and hold still 3 s: exactly one change), click, arrows, keyboard, touch drag (dispatch pointer events), reduced motion (emulate), no-JS (fetch HTML and confirm the resting markup), a colour with white label and one with ink label. Screenshots of the resting fan with two different front colours at 1440, 1024, 768, 390, compared against `home.png` and `hero-fan.png`.
- [ ] **Step 7:** Full checks, commit.

### Task 3: Home hero, left column and in-stock strip

**Spec sections:** Home, "Hero" (left column, results) and "In-stock strip".

**Files:**

- Modify: `sections/home-matcher.liquid`, `assets/home-matcher.js`, `templates/index.json`
- Test: `tests/js/home-matcher.test.mjs` (create; move any pure logic there)

**Interfaces:**

- Consumes: `<swatch-fan>.showCode(code)` (Task 2); laminate data fetch and row building already in `assets/home-matcher.js`.
- Produces (pure, tested): `brandLine(brands)` → "Formica, Laminex, Prime, Wilsonart, Egger and four more brands" (top five by count, ties by name; five or fewer brands listed with "and" before the last; number words to nine); `inStockLine(inStock, total, tail)`.

- [ ] **Step 1:** Failing tests for `brandLine` (9 brands, 5, 2, 1, 0) and `inStockLine` (22 of 41 with tail, 41 of 41, 0 of 41, blank tail).
- [ ] **Step 2:** Implement; tests pass.
- [ ] **Step 3:** Rebuild the left column and results panel; "Try" pills (omit a pill with no result; verified server-side or on first data load without layout shift); stat row; no-JS form action; hover or focus on an in-stock result row calls `showCode`.
- [ ] **Step 4:** In-stock strip.
- [ ] **Step 5:** Browser checks at 1440, 1024, 768, 390: type "concrete" (rows as the live site, chip 42 px wide), click each "Try" pill, Enter, a no-result query, a refused add, hover a row and see the fan move, keyboard only. No layout shift when results open beyond pushing content below (measure CLS). Screenshots against `home.png`.
- [ ] **Step 6:** Full checks, commit.

### Task 4: Home, the rest

**Spec sections:** "Shop by product", "Steps", "Trade band".

**Files:**

- Create: `sections/home-steps.liquid`
- Modify: `sections/home-product-lines.liquid`, `sections/home-trade-band.liquid`, `templates/index.json`

- [ ] **Step 1:** Rebuild the three sections to the spec with its exact copy as setting defaults and in `templates/index.json`.
- [ ] **Step 2:** Browser checks at 1440, 1024, 768, 390 against `home.png`; signed-out buttons present; prices through `money_with_currency`; image wells hold every product image without cropping.
- [ ] **Step 3:** Full checks, commit.

### Task 5: Range page

**Spec sections:** "Range page".

**Files:**

- Modify: `sections/colour-range.liquid`, `assets/colour-range.js`, `templates/collection.colorfill.json`, `templates/collection.topseal.json`
- Test: `tests/js/colour-range.test.mjs`

**Interfaces:**

- Consumes: `swatch-card` (`md`, `sm`); existing pure functions in `assets/colour-range.js`.
- Produces (pure, tested): `shippingLine(cartTotalCents, thresholdCents, sentence, freeSentence, format)`; `headingText(count, inStock, dueBack)`; `variantFor(cell, format, wantOuter)` choosing the variant id and price for the Format control.

- [ ] **Step 1:** Failing tests for the three functions (under, at and over the threshold; blank sentence; counts 0, 1, many; due-back on and off; Tube and Boxed kit, Single and Outer, a product with one format).
- [ ] **Step 2:** Implement; tests pass.
- [ ] **Step 3:** Rebuild the page: hero band, filter bar with Format control, in-stock grid with plus buttons and quantities, the "more due back" tile, the due-back band, the cart bar sentence.
- [ ] **Step 4:** Browser checks on `/collections/colorfill?view=colorfill` and `/collections/topseal?view=topseal` at 1440, 1024, 768, 390: add two of one colour (button shows 2, header count, bar text), switch to Boxed kit and add, filter by family and by text, a refused add, `?page=2` and `?filter.v.availability=1` still list everything, sticky filter bar does not cover focus targets. Empty the cart. Screenshots against `range.png`.
- [ ] **Step 5:** Full checks, commit.

### Task 6: Colour page, in stock

**Spec sections:** "Colour page" up to "Sold out in every variant".

**Files:**

- Modify: `templates/product.colorfill.json`, `sections/main-product.liquid`, `snippets/product-variant-options.liquid`, `snippets/colorfill-matches.liquid`, `snippets/colorfill-siblings.liquid`, `snippets/colorfill-topseal-link.liquid`, `snippets/product-details-title.liquid`, `snippets/buy-buttons.liquid`, `assets/unika.css`
- Create: snippets as needed for the gallery well and the documents list (`snippets/colour-gallery-well.liquid`, `snippets/product-documents.liquid`)

**Interfaces:**

- Consumes: `swatch-card` (`lg`, `sm`), trust strip and `settings.u_dispatch_promise` (Task 1).
- Produces: the in-stock band renders each colour with `data-code`, `data-hex`, `data-name`, `data-url`, `data-variant-id` (the variant Add would add for this buyer), `data-price` (formatted) on its cells, inside an element `[data-colours-in-stock]`. Task 7 reads these.

- [ ] **Step 1:** Rebuild the layout to the spec. `main-product` is at the LiquidComplexity limit: put new logic in snippets, and keep theme check at the baseline.
- [ ] **Step 2:** Browser checks on an in-stock colour with a boxed kit, one without, and a TopSeal page (must be unchanged apart from shared pieces) at 1440, 1024, 768, 390: Format and Pack switching (price, total, Code, `?variant=`), add to cart, gallery thumbnail switching, documents list, tick lines, B2B line hidden rule by reading the Liquid. Screenshots against `colour-in-stock.png`.
- [ ] **Step 3:** Full checks, commit.

### Task 7: Colour page, sold out

**Spec sections:** "Sold out in every variant".

**Files:**

- Create: `snippets/colour-sold-out.liquid`, `assets/colour-sold-out.js`
- Modify: `sections/main-product.liquid` (one render), `assets/unika-colour.js`, `templates/product.colorfill.json`
- Test: `tests/js/unika-colour.test.mjs`

**Interfaces:**

- Consumes: `[data-colours-in-stock]` cells (Task 6); shared add path and refusal classifier.
- Produces (pure, tested): `UnikaColour.hexToLab(hex)`, `UnikaColour.nearest(hex, candidates, n)` → the `n` candidates with the smallest CIE76 distance, stable order, ignoring blank or malformed hexes and the colour itself.

- [ ] **Step 1:** Failing tests for `hexToLab` (white, black, a mid grey within 0.5 of reference values) and `nearest` (returns n, sorted by distance, excludes self, fewer candidates than n, bad hexes skipped).
- [ ] **Step 2:** Implement; tests pass.
- [ ] **Step 3:** Build the sold-out panel with the contact form (success and error states, `return_to` the product URL with an anchor), closest colours, the "when back in stock" price line.
- [ ] **Step 4:** Browser checks on a sold-out colour at 1440 and 390: panel, four closest colours look close, Add on one works then empty the cart, no buy UI present, no-JS fallback by fetching HTML. Do not submit the form; verify its fields in the HTML (`form_type` contact, email field named `contact[email]`, hidden fields present). Screenshots against `colour-sold-out.png`.
- [ ] **Step 5:** Full checks, commit.

### Task 8: QA sweep and owner gate

- [ ] **Step 1:** Sweep 16 pages at 1440, 1024, 768 and 390: home, both ranges, an in-stock colour, a sold-out colour, a TopSeal product, a MitreBond product, cart, colour matcher, order pad, trade, trade application, contact, technical documents, search, a policy page. For each: 0 `Liquid error`, no horizontal scroll, no console errors, no uppercase transform, no bracketed placeholder, targets at least 44 px, visible focus. Used states: home with a typed query, fan after ten changes, range after an add, colour page after a Format switch.
- [ ] **Step 2:** Page weight and Core Web Vitals proxies against live for home, range and colour page: HTML bytes, render-blocking sheets, LCP element and time, CLS, total blocking time during the fan's opening. Home must not be slower than live on LCP by more than 100 ms in the same run.
- [ ] **Step 3:** Fix what the sweep finds; commit.
- [ ] **Step 4:** Controller: send the owner the preview link, the pages to check, the outstanding facts and the rulings.

### Task 9: Go live (after the owner approves)

- [ ] **Step 1:** `git fetch`; merge `origin/main` into the branch if it moved, keeping any theme-editor content; re-run the checks.
- [ ] **Step 2:** Final whole-branch review and its one fix wave.
- [ ] **Step 3:** Push the branch head to `main` (fast-forward). Verify the live home, both ranges, an in-stock and a sold-out colour page and the cart: 0 `Liquid error`, fan present, add to cart works.
