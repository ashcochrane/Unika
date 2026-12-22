# NZ + AU catalogue load — design

**Date:** 2026-12-21
**Status:** draft, awaiting owner approval
**Store:** `unika-nz.myshopify.com` (Grow plan, native B2B)
**Operator:** Engage Connect Limited (taking over from Beauty Craft; same owners)

## Intent

Get every product Engage Connect sells for Unika onto unika.co.nz, priced from the
IPS landed-cost price list, set up for NZ retail, NZ trade and AU trade in the way
Shopify recommends. Australia is ready to sell but is built **switched off**; going
live later should be one switch plus courier setup.

This is job 1 of 4 (products → emails/Engage Connect cutover → trade end to end →
design). Design and the Engage Connect rebrand are out of scope here except where
this work touches them.

## Goals

1. All price-list SKUs that are Active for NZ are live on the store, with images.
2. Every live variant carries the price list's NZ store price and NZ trade price;
   every AU-active variant carries its AU trade price in AUD.
3. Markets follow Shopify's blended-store model (below), with no overlap.
4. ColorFill is restructured to one product page per colour.
5. Product data is complete enough for search, Google Shopping and courier rates.

## Non-goals

- Theme redesign (job 4). Only the template work ColorFill needs is in scope.
- Changing business numbers. Markups and rates come from the price list as-is.
- AU tax registration, AU courier (Starshipit), AU stock counts — owner/accountant.
- Customer-specific pricing (needs Plus).

## Anti-goals (fails even if it "works")

- Any price change reaches customers before the owner has reviewed the before/after.
- A product goes live without an image.
- An existing product URL 404s.
- An AU company sees NZ prices, or a retail visitor sees trade prices.
- A merge to `main` happens without a dev-theme check (merging is a deploy).

## Source of truth

`Engage_Unika_IPS_Landed_Cost_Price_List_IPS_v15.12.26 (1).xlsx` on the nyro
shared drive (file id `1f7YhKZjvmf_YQwa1wS9cDXl65zEme2kv`), downloaded and read
with cached formula values.

- **Products tab** — 169 IPS SKUs. Status NZ: 143 Active / 26 On hold.
  Status AU: 52 Active / 117 On hold.
- **Shopify prices tab** — one row per existing Shopify variant (103), with
  `New Store Price NZ$`, `NZ Trade Price NZ$`, `AU Trade Price AU$`.
- **Price rule** (from the sheet): 1 unit = NZ retail unit price; full outer =
  NZ wholesale outer price; other qty = qty × wholesale unit price. NZ Trade and
  AU Trade = qty × trade unit price. All prices ex GST.
- New SKUs (not yet in Shopify) take their prices from the Products tab using the
  same rule.
- Product numbers: wholesale = IPS part no; retail = IPS part no + `-1`.

Gap today: 95 SKUs are not in Shopify — 70 NZ-active (30 also AU-active),
25 on hold in both. Breakdown: 19 ColorFill Box colours, 19 ColorFill Tube colours,
14 ColorJoint, 11 cleaners, 4 ColorSeal, 3 bolts, plus MitreBond, MitrePen,
flooring, jig, solvent, applicator, outer box, rods, one TopSeal colour.

Three sheet flags to resolve during the load: one SKU missing digits
(`71103435-MBNEW-24`), one SKU suffix `-2` on a 6-pack, one pack-qty/description
mismatch (pack 50 vs "BOX 25").

## Markets and catalogs (Shopify's recommended blended-store model)

| Market               | Type   | Condition                   | Catalog                   | Currency | State                       |
| -------------------- | ------ | --------------------------- | ------------------------- | -------- | --------------------------- |
| New Zealand (Retail) | Region | NZ                          | none (store prices)       | NZD      | live (exists)               |
| New Zealand (Trade)  | B2B    | company locations **in NZ** | 1: NZ Trade, fixed prices | NZD      | live (exists, needs fixing) |
| Australia (Trade)    | B2B    | company locations **in AU** | 2: AU Trade, fixed prices | AUD      | **built, off**              |

Catalog slot 3 is never spent (Grow cap is 3).

Changes from live:

1. NZ Trade market condition is currently `applicationLevel: ALL` — narrow to NZ
   company locations so an AU company can never land in it.
2. Delete the draft `australia` **region** market (no AU retail). Create AU Trade
   as a B2B market.
3. NZ Trade price list is a 5% percentage adjustment with 0 fixed prices —
   replace with fixed per-variant prices from the sheet. Variants with no trade
   price fall back to the adjustment, so the adjustment is kept at 0%.
4. Add an AU warehouse **location**. AU Trade fulfils from it. Stock quantities
   are entered by the owner; until then AU inventory is 0 and AU stays off anyway.
5. Products are published to a market only if their sheet status for that market
   is Active. AU Trade catalog publication = the AU-active set only.

## Product structure

### ColorFill — one page per colour (decided)

Research and the UK retailers (Wickes, B&Q, Travis Perkins) put each colour on
its own page because buyers search by their benchtop colour. So:

- One product per colour: `ColorFill – <Colour>`, handle `colorfill-<colour>`.
- Options: **Format** (`Tube 25g`, `Boxed kit 25g`) × **Pack** (`Single`,
  `Outer of 9` for tubes / `Outer of 10` for boxes — from the sheet's pack qty).
  A colour that exists in only one format gets only that format.
- 41 colour products in total (22 existing + 19 new), from the merge of the 22
  `colorfill-tube-*` products and the 22 `colorfill-box` variants plus the new ones.
- `colorfill-box` and the old `colorfill-tube-*` URLs **301-redirect** — box to a
  new `ColorFill` collection, each tube to its colour product. The two
  `*-copy` duplicate tube products are dropped and redirected.
- Each colour page shows sibling swatches linking to the other 40 colours
  (theme work; Plus-only combined listings are not available). Swatch colour
  comes from the existing laminate metaobjects (`colorfill-hex-map`).
- Each colour page lists "Matches these laminates" from the Colour Matcher data,
  which is what makes 41 pages non-duplicate content.
- Order pad, Colour Matcher and quick-order list keep working — they are
  variant-based; their product-handle settings are updated to the new handles.

TopSeal is already one product per colour; it stays that way and the new
Graphite Ice colour is added the same way.

### Everything else

Existing products keep their handles. New products follow the same pattern:
one product per item, pack size as a variant option where the sheet sells both a
single and an outer.

### Data on every product and variant

- Vendor `Unika`; Shopify standard product category (taxonomy), product type, tags.
- SKU in the existing `<part no>-<supplier code>` format (see SKUs below).
- Barcode (EAN/GTIN) where known — several image filenames carry EANs
  (`50237780…`); request the full list from IPS. Needed for Google Shopping.
- Weight per variant (from outer weight ÷ pack qty, outer weight for outers) —
  courier rates depend on it.
- Metafields: IPS part no, supplier code, pack qty, unit size, DG flag,
  outer dimensions. DG drives shipping restrictions later; it is recorded now.
- SEO title + meta description per product; image alt text.
- **What trade can buy (owner decision):**
  - NZ Trade: singles **and** outers, as today. No quantity rules.
  - AU Trade: **full outers only, for now** — likely to change. Enforced with
    per-catalog quantity rules in the AU Trade price list (the Single variant gets
    minimum = increment = pack qty, or is otherwise not orderable), and the order
    pad shows AU buyers outer pack sizes only. It must be reversible by editing the
    AU catalog alone — no theme change needed to allow singles later.

## Images

- **Have:** "Unika Images" Drive folder (139 files) covers the existing products,
  plus bolts, floor kits, MitreBond, rods and some cleaners among the new ones.
- **Missing:** the 19 new ColorFill colours, all 14 ColorJoint, most new cleaners,
  ColorSeal.
- **Plan:**
  1. Draft an email to IPS (eu.sales@ipsadhesives.com) asking for pack shots and
     EANs for the missing SKUs. Owner sends it; Claude does not send mail.
  2. For new ColorFill colours, generate the swatch image (the `- 2` image) from
     the laminate metaobject colour, matching the existing swatch style.
  3. Images are optimised (≤2048px, WebP/JPEG, consistent square crop, white
     background) and named for SEO before upload.
  4. **No image → product stays Draft.** It is created with full data and prices
     so it goes live the moment its image arrives.

## Status rules

| Sheet NZ | Sheet AU       | Shopify                                    |
| -------- | -------------- | ------------------------------------------ |
| Active   | Active         | Active, in NZ Retail + NZ Trade + AU Trade |
| Active   | On hold        | Active, in NZ Retail + NZ Trade            |
| On hold  | On hold        | Draft                                      |
| any      | — but no image | Draft until image                          |

Checked against the sheet: every one of the 103 existing variants is on the
Shopify prices tab; only `magic-eraser` is On hold (NZ and AU). No SKU is On hold
for NZ but Active for AU, so that case does not arise.

- `magic-eraser` → Draft, with a 301 to the cleaners collection (no URL 404s).
- A new ColorFill colour counts as "has an image" when it has the shared ColorFill
  pack shot plus its generated colour swatch — so all 41 colours can launch
  together; IPS pack shots replace them when they arrive.

## Stock: singles and outers

All 103 live variants track stock and stop selling at zero (`DENY`). A single and
an outer are the same physical stock, so:

- Stock is counted **in single units**, on the Single variant.
- The Outer variant is a **Shopify Bundles multipack** (free Shopify app) of
  N × the Single, so selling an outer draws N singles from stock and nothing
  oversells. Where an item is sold only by the outer, it is a plain variant.
- New SKUs start at 0 stock; the owner supplies NZ (and later AU) counts before
  go-live. Zero-stock products are live but show "sold out" rather than vanishing.

## SKUs

Existing SKUs (format `<IPS part no>-<supplier code>`) are **not renamed in this
job**: MYOB Sync and GoSweetSpot match on SKU, and renaming breaks sync silently.
New products follow the existing format. The move to Engage Connect product
numbers (wholesale = part no, retail = part no `-1`) happens with the Engage
Connect / MYOB cutover (job 2), when the new MYOB file's items are created to
match. IPS part no is stored in a metafield now so that switch is mechanical.

Prices do not depend on job 2 and can go live on their own.

## Rollout order (and the review gate)

1. **Dry run.** Build a before/after price report for all 103 existing variants
   and a preview list of the 95 new SKUs. **Owner reviews and approves** (prices
   move −35% to +41%).
2. Market fixes (narrow NZ Trade, delete AU region market, create AU Trade off,
   add AU location).
3. Load new products as Draft with data, prices, images where available.
4. ColorFill restructure on the dev theme; redirects prepared, not yet live.
5. Owner checks the dev theme.
6. Go live in one window: apply approved prices, publish, switch redirects,
   merge theme to `main`. Watched for an hour after.

Each write is scripted and idempotent (keyed on SKU), with a JSON snapshot of the
affected products taken before writing so any step can be rolled back.

## Access needed

- Current CLI store auth lacks `read_metaobjects`, `read_legal_policies`,
  `write_online_store_navigation` (redirects) and possibly B2B company scopes —
  re-auth once with the full set before step 2.
- Theme pushes via Shopify CLI to the dev theme `130931064929`.

## Decided by the owner

- Load everything in the price list; NZ and AU.
- One page per ColorFill colour.
- Shopify's native B2B on Grow; markets per the table above.
- AU fully built, switched off.
- NZ trade buys singles and outers; AU trade buys full outers only, for now.

## Claude's calls (correct any)

- On-hold SKUs load as Draft rather than being skipped.
- No product goes live without an image.
- Tube and box merge into one page per colour, as options.
- AU region market deleted rather than repurposed.
- NZ Trade adjustment set to 0% once fixed prices exist.
- IPS is asked for missing images and EANs; swatches generated meanwhile.
- Stock counted in singles; outers are Shopify Bundles multipacks.
- Existing SKUs untouched until the MYOB cutover (job 2); new SKUs match them.
- `magic-eraser` drafted and redirected.
- Shared pack shot + generated swatch is enough for a new colour to launch.
- New prices go live independently of the Engage Connect cutover.

## Left to the builder

Script language and structure, GraphQL batching, image processing tooling,
exact SEO copy, metafield namespace naming, redirect mechanics.
