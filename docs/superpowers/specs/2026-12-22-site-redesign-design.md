# Unika site redesign — design

Date: 2026-12-22. Status: look approved by the owner from mock-ups ("I like it!"); this
document awaits approval.

Mock-ups (the visual reference for everything below):

- Canvas: https://claude.ai/artifact/C26FLGiBk9ge6CMJVqpR3B
- Source copies: `docs/superpowers/specs/2026-12-22-site-redesign-mockups/`
  (`Main.dc.html` home, `Colour.dc.html` colour page, `Range.dc.html` ColorFill range,
  `ColourPhone.dc.html` colour page on a phone). Read the markup and inline styles in
  these files for exact sizes, colours and copy. They are mock-ups, not theme code.

## Why

The owner wants unika.co.nz to look "very professional and sleek" and be "really easy
for our trade customers to use". The customer is a joinery shop restocking, not a
consumer browsing. They arrive knowing a laminate or a code and want the matching
product in the cart quickly.

Today the site has two looks. Most pages are the original olive-and-cream Dawn styling
with uppercase headings. The Trade page, order pad and trade application were built
later in a cleaner style (white, black, a red rule, a strip of laminate colours). The
home page is a banner and three boxes, so a returning customer clicks through several
pages to reach a product.

## Goals

1. One look across the whole storefront, extending the Trade pages' style.
2. The fastest path from "I have this laminate" or "I know this code" to "it is in my
   cart": on the home page, on the range page, and on a phone.
3. Price, GST basis, pack size and stock are visible without a click wherever a product
   can be added.
4. Everything works on a phone at 390 px wide, with 44 px touch targets.

## Non-goals

- Switching theme, adding apps, or changing checkout.
- Redesigning Shopify-hosted customer account pages.
- Rewriting product descriptions or commissioning photography.
- Changing prices, catalogue data, markets or B2B rules (the catalogue project owns
  those: `docs/superpowers/specs/2026-12-21-nz-au-catalogue-design.md`).
- Email addresses and notification templates (separate job).

## Anti-goals (a failure even if it looks good)

- The order pad, colour matcher, trade application or trade bar stop working.
- Pages get slower or heavier. No scroll-reveal animation, no new JavaScript library.
- A hardcoded `NZD`, `$`, or "ex GST" that is wrong for an AU or B2B buyer.
- The live theme changes before the owner approves the redesign on a test theme.

## Constraints

- `main` deploys to the live store. All work is on branch `feature/site-redesign`,
  which is cut from `feature/nz-au-catalogue` (it depends on the one-page-per-colour
  ColorFill products, the `colorfill` collection and the siblings/matches snippets).
- The redesign gets its **own new unpublished theme** (name it "Unika redesign").
  Theme `130931064929` is the catalogue go-live candidate and must not receive
  redesign changes.
- The live theme reads the store's navigation menus. **Create new menus** for the new
  header and footer and point the redesign theme at them. Do not edit `main-menu`,
  `footer`, `resources-menu` or `about-menu`.
- New collections are additive store data and are allowed (see Collections).
  Anything else that changes store data needs the owner's say-so.
- Money goes through `money_with_currency` wherever a trade or AU buyer can see it.
  GST wording comes from the market and customer, never a theme constant (the theme
  already has market-aware tax text; reuse it).
- Plain CSS and Dawn's settings. Do not activate the dormant Tailwind toolchain.
- `shopify theme check` and `npm run format:check` stay clean for changed files.
- Accessibility: text contrast 4.5:1 or better, visible keyboard focus, real buttons and
  links, `prefers-reduced-motion` respected.

## Approaches considered

1. **Restyle the existing Dawn theme in place (chosen).** Keeps the order pad, colour
   matcher, trade pages and per-product templates. One stylesheet of shared tokens plus
   reworked header, footer, home, range and product layouts. Cost: Dawn's base CSS must
   be overridden carefully.
2. **Move to a new theme** (Horizon or a paid B2B theme). Cleaner starting point, but
   the trade work, matcher and custom templates would all be rebuilt. Rejected.
3. **Keep the olive look and tidy it.** Cheapest, but leaves two looks and does not fix
   the restocking path. Rejected; the owner approved the new look.

## The look

| Token       | Value                | Use                                                        |
| ----------- | -------------------- | ---------------------------------------------------------- |
| Ground      | `#FFFFFF`            | Page background                                            |
| Ink         | `#1A1C22`            | Text, outlines, secondary buttons                          |
| Slate       | `#242833`            | Utility bar, footer, cart summary bar                      |
| Surface     | `#F3F3F3`            | Panels, image wells, trade band                            |
| Rule        | `#DCDDDF`            | Hairlines and card borders                                 |
| Muted text  | `#444955`, `#555B66` | Supporting copy (both pass 4.5:1 on white and on Surface)  |
| Unika red   | `#D6221A`            | The primary action (Add) and one short rule. Nothing else. |
| Stock green | `#17703A`            | "In stock" text only                                       |

- The olive (`#A1A74B`), cream (`#F9F9EC`) and dark-olive colour schemes are retired.
  Every section using them moves to Ground, Surface or Slate.
- The Trade pages' `--trade-red` (`#E1251B`) becomes the shared Unika red.
- **Type.** Headings: Montserrat 700/800 (the lettering of "Products" in the logo),
  sentence case, never all caps. Body and data: Source Sans (Shopify's Source Sans Pro,
  or self-hosted Source Sans 3) at 17 px, line-height 1.45. Prices use tabular figures.
- **Shape.** 6 px radius on buttons and inputs, 8 px on option cards, 10 px on panels.
  Inputs and outlined buttons have a 2 px Ink border.
- **Signature: the laminate sample chip.** A 3:4 rounded rectangle in the colour's hex
  with a punched hole at the top and a thin inner outline so pale colours show on white.
  It is used wherever a colour is shown: home board, matcher results, range grid,
  colour page, colour matcher table. One shared snippet.
- **Logo.** "UNIKA Products" without the "For Australasia, distributed by Beauty Craft
  Surfaces" line (owner confirmed). Files are in the mock-ups folder. The original SVG
  embeds raster images, so a PNG at 2x is acceptable.
- **Motion.** None on scroll. Only state changes the customer caused (a selected
  option, an item added).

## Screens

### Header and navigation (every page)

- Utility bar (Slate): the shipping message on the left. On the right, the GST basis
  for the current market ("All prices exclude GST" for NZ retail today).
  - The shipping message stays text the owner edits in the theme editor. It is an NZ
    offer with a dollar figure in it, so it shows only to buyers in the NZ markets
    (retail and trade, as today). AU buyers see no shipping message until the owner
    supplies one. _(Designer's call.)_
- Main row: logo; an always-visible search field using the theme's predictive search
  ("Search a product, colour or code, like CF436"); "Trade log in", or the account link
  when signed in; cart with item count.
- Nav row: product lines on the left (ColorFill, TopSeal, MitreBond, Bolts and rods,
  Jigs, Cleaners). On the right: Colour matcher, Quick order pad (in Unika red),
  Technical documents.
- Phone: logo, search icon, cart with count, menu button. The menu drawer lists the
  same links in the same order.
- The existing trade context bar for signed-in B2B buyers stays, restyled to the tokens.
- The header stays sticky.

### Footer (every page)

Slate. Four columns: Shop, Trade, Help, Contact. One line beneath: "Unika products are
distributed in New Zealand and Australia by Engage Connect Limited." Payment icons
stay. The Contact column is hidden until the owner supplies a phone number and email.

### Home (`Main.dc.html`)

1. **Matcher hero.** Left: heading "Find the ColorFill that matches your laminate",
   one supporting line, a text field that searches every laminate by name, range or
   code as the customer types, and up to three result rows. A row shows the chip, the
   laminate name, its range and code, the ColorFill code, the TopSeal code, and an
   **Add** button when that ColorFill colour is stocked ("Not stocked" otherwise).
   A link opens the full colour matcher. Right: a Surface panel with a board of every
   stocked ColorFill colour as chips, each linking to its colour page, labelled with
   its code.
   - Add follows the existing rule: the Single tube for everyone, the Outer for AU
     trade buyers.
   - The laminate data must not be rendered into the home page's HTML as 299 rows.
     Load it when the field is first used.
2. **Shop by product.** Six tiles, one per product line: photo, name, one line on what
   it is for, "From $X" with the GST basis. Each links to that line's collection.
3. **Trade band** (Surface). For guests: heading, short red rule, "Apply for an
   account" and "Log in", and three short benefits. For signed-in B2B buyers: the
   buttons become "Quick order pad" and "Your orders and invoices".
4. Footer.

The current banner, category boxes, "Popular products", olive rich-text band and
Beauty Craft/Unika multirow are removed from the home page.

### ColorFill range (`Range.dc.html`)

The `colorfill` collection gets its own template.

- Title, one line of description, and a prominent link: "Ordering several colours? Use
  the quick order pad".
- A control bar: a text filter (name or code), colour-family buttons (All, Whites and
  creams, Greys, Oaks and browns, Darks), and a Tube / Boxed kit switch.
- A grid of chips: 8 across on desktop, 4 on a tablet, 3 on a phone. Each cell has the
  chip, the colour name, the code for the chosen format, and an Add button. After
  adding, the button reads "N in cart, add" in the outlined style.
- A Slate bar under the grid: "N items in your cart, $X" with the GST basis, and
  "View cart".
- Filtering happens in the browser; all colours are in the page.
- **What Add adds.** The variant of the chosen format in the pack the buyer may buy:
  the Single for everyone, the Outer for AU trade buyers (the same rule and the same
  shared check as the matcher). The line above the grid states that variant's price
  and pack ("$13.38 each" or "$104.87 per outer of 9"). _(Designer's call.)_
- **Counts.** "N in cart, add" counts only the variant that button adds. The Slate bar
  shows the whole cart's item count and subtotal. _(Designer's call.)_
- **A colour missing the chosen format** stays in the grid with "Tube only" or "Kit
  only" in place of the Add button, and is left out of the count above the grid. The
  mock-up assumes every colour has both; the catalogue does not. _(Designer's call.)_
- Colour family is derived from the colour's hex (the mock-up's script shows one way).
- **TopSeal uses the same layout** with TopSeal hexes and no format switch, since a
  grid of identical cartridge photos has the same problem.

### Other collections

Standard product grid, restyled: white cards with a Rule border, photo, name, pack
sizes, "From $X" with the GST basis, and quick add. The olive tag-filter buttons become
outlined pills.

### Product pages (`Colour.dc.html`, `ColourPhone.dc.html`)

Shared by every product template:

- Two columns on desktop, one on a phone. Title in sentence case.
- Price block: the price large, with the theme's existing market-aware tax note
  beside it (`price-tax-note`). Stock line under it.
  - The mock-up also shows a second "incl GST" figure. **Do not build it.** Liquid
    cannot read a market's tax rate, and a rate kept in the theme would be a second
    copy that goes wrong in AU. One price, with its basis stated. _(Designer's call.)_
- Options as cards, not pills. A pack card shows its price, and a multipack shows the
  per-unit price ("$11.65 each, sealed carton").
- Quantity stepper and a Unika red Add button that shows the running total.
- On a phone the quantity and Add button sit in a bar fixed to the bottom of the screen.
- For guests, one line: "Have a trade account? Log in to see your pricing."
- Technical documents and shipping as plain links. Description below.

ColorFill colour pages add:

- The gallery leads with a large chip carrying the colour name and code. Product
  photos follow as thumbnails.
- "Matches these laminates" as a plain list (name, finish, range, code).
- A link card to the matching TopSeal when one exists.
- "Other ColorFill colours" as a chip row with the current colour ringed.

The existing per-line templates (TopSeal, MitreBond, EasiBolt, jigs, cleaners and the
rest) keep their content blocks and take the shared styling.

### Cart

Behaviour unchanged. Restyled: line items in a clean table, subtotal with its GST
basis, red checkout button.

### Colour matcher, Trade, order pad, trade application

No layout changes. They take the shared tokens and fonts. In the colour matcher table
the hex cells become chips and the search field takes the new input style.

### Everything else

Search results, 404, contact, technical documents, About ColorFill and the login pages
inherit the tokens. No bespoke layouts.

## Collections

The nav and home tiles need one collection per product line. `colorfill` exists.
Create smart collections for TopSeal, MitreBond, Bolts and rods, Jigs and Cleaners,
published to the Online Store, by the product type (or the rule that fits; check the
live product types first). The existing `benchtop-installation`, `benchtop-care` and
`rapid-adhesives` collections stay and keep their URLs.

## Rollout

1. The catalogue go-live (catalogue plan, Task 11) is separate and happens first, when
   the owner approves prices. The redesign does not wait for it to be built, but it
   cannot go live before it.
2. Build on the new unpublished theme in slices that each leave the theme working:
   foundation (tokens, fonts, header, footer); home; range and collections; product
   pages; cart, matcher and trade alignment.
3. **Owner gate:** the owner reviews the test theme by preview link, on desktop and on
   a phone, and approves.
4. Go live by merging to `main` after `git pull`, following the repo's deploy rule.

## Where the mock-ups are not the spec

The mock-ups fix the look. Where they and this document disagree, this document wins:
the "incl GST" figure, the assumption that every colour comes in both formats, sample
copy such as "ships next working day", and the placeholder contact details.

## Left to the builder

- CSS structure (one new stylesheet of tokens and components is expected; how Dawn's
  base is overridden is the builder's call).
- How fonts are loaded, how the logo file reaches the store, and how the home matcher
  loads its data.
- Breakpoints between the stated phone, tablet and desktop layouts.
- Liquid structure: new sections versus restyled existing ones.

## Needed from the owner (not blocking the build)

- Phone number and email for the footer.
- Whether "ships next working day" is a promise you make. If not, the stock line just
  says "In stock".
- Per-colour product photos, if you want them. Every new colour page currently has the
  same generic ColorFill photo, which is why the chip leads.
