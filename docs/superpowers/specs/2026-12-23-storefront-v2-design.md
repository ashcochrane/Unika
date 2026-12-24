# Storefront v2: home, ColorFill range and colour pages

Date: 2026-12-23. Status: approved by the owner ("Lets go ahead and change the designs to the following").

## Intent

The first redesign is live. The owner finds the home page "getting there" but wants it "more professional, modern, sleek and less AI like", and has supplied four page designs and one detail image. This spec turns those images into a build. The images are the authority for layout, hierarchy and copy; this document records the exact copy, the behaviour the images cannot show, and the calls made where the images are silent.

Mock-ups (PNG, 840 px wide; read them with your image tool):

- `2026-12-23-storefront-v2-mockups/home.png`
- `2026-12-23-storefront-v2-mockups/hero-fan.png` (the fan with a different colour in front)
- `2026-12-23-storefront-v2-mockups/range.png`
- `2026-12-23-storefront-v2-mockups/colour-in-stock.png`
- `2026-12-23-storefront-v2-mockups/colour-sold-out.png`
- `2026-12-23-storefront-v2-mockups/live-home-before.png` (the live page being replaced)

The blue outlines in two of the images are selection marks from the design tool, not design.

## Goals

1. Home, range and colour pages match the mock-ups at 1440 wide, and degrade to a considered layout at 1024, 768 and 390 (no phone mock-ups exist; see Responsive).
2. The hero colour fan is the one memorable thing on the site: it responds to the pointer, and its motion is smooth at 60 fps and above on a mid-range laptop and a phone.
3. Nothing the first redesign fixed regresses: money through `money_with_currency`, GST wording from the market, AU trade buyers can only add outers, 44 px targets, visible focus, no `text-transform: uppercase`, reduced motion respected, every add updates the header count and reports a refusal.

## Non-goals

- Cart, colour matcher page, order pad, trade pages, search and non-ColorFill product pages keep their current layout. They inherit shared changes only (header, footer, trust strip, tax note wording, tokens).
- No store data changes except where a task says so. No new apps.
- No phone-specific redesign beyond a sound responsive layout.

## Anti-goals

- A fan that stutters, pops, or spins away from under the pointer.
- Placeholder text such as `[YOUR DISPATCH PROMISE]` reaching a visitor. A fact the owner has not supplied renders nothing.
- A promise the store does not keep (dispatch times, restock dates, notifications that nobody sends).

## Tokens and type (unchanged unless listed)

Existing `--u-` tokens stay. Slate (`--u-slate`, `#242833`) is now used for full-width hero bands (home hero, range hero) and for the colour page gallery well. Ground `#ffffff` is the page; Surface `#f3f3f3` is for panels, image wells and bands. Red is for Add, the quick order pad link, the trade band's short rule, and status. Headings Montserrat 800; body Source Sans 3 (as now).

Changes:

- Header search field: 1 px `--u-line-strong` border in place of the 2 px ink border; placeholder "Search a product, colour or code".
- Tax note wording (one source, `snippets/price-tax-note.liquid`): excluding case reads "Excluding GST, added at checkout"; short form used in sentences reads "excluding GST". The including case reads "Including GST". No dash characters in visitor copy.
- Footer is on Ground with Ink text (was Slate).

## Shared components

### Swatch card (`snippets/swatch-card.liquid`, styles in `assets/unika.css`)

A colour sample shaped like a laminate swatch: portrait rectangle (ratio 3:4), 8 px radius (scaled down on small sizes), the colour as a flat fill with a soft diagonal sheen (a linear gradient overlay, lighter top-left to slightly darker bottom-right, about 8% each way), a 1 px inner line at 8% ink so pale colours hold their edge on white, a soft shadow, and a punched hole near the top centre (circle, about 12% of card width, centred about 14% down) showing what is behind the card. On Ground the hole is white; on Slate it is Slate. Optional label bottom-left in Montserrat 800: colour name, then code on the next line; ink on light colours, white on dark ones (choose by luminance, reuse `assets/unika-colour.js`).

Sizes: `lg` (colour page gallery, fan), `md` (range grid), `sm` (chips in lists and bands, the existing `colour-chip`). The existing `snippets/colour-chip.liquid` stays for `sm` and gains the sheen. A blank hex renders the Surface fallback as now.

### Trust strip (`sections/trust-strip.liquid`)

Four items in a row on Ground with a hairline above and below; each has a 20 px line icon, a bold title and one or two lines of muted text. Items are blocks with settings (icon choice from truck, shield, phone, card; title; text). A block with a blank title does not render; the strip does not render with no blocks left. Used on home (after the hero) and on product pages (above the footer). Default content:

| Icon   | Title                       | Text                                                         |
| ------ | --------------------------- | ------------------------------------------------------------ |
| truck  | (dispatch promise, blank)   | (blank until the owner supplies it)                          |
| shield | The New Zealand distributor | Genuine Unika stock, held and supported in NZ                |
| phone  | Talk to a person            | +64 9 431 8184 (hours appended when the owner supplies them) |
| card   | Free NZ shipping over $250  | Courier rate calculated at checkout below that               |

The store has no flat rate: below $250 the courier app quotes at checkout, so the mock-up's "Flat rate below that" is replaced as shown.

### Footer (`sections/footer.liquid`)

Ground background, hairline above. Five columns at 1440: brand column (logo, then "Benchtop installation and care products, distributed in New Zealand and Australia by Engage Connect Limited."), Shop, Trade, Help, Contact (phone, email, then an hours line that renders only when set). Bottom row: "© 2026 Unika" left (year from Liquid), policy links right. No payment icons. Menus are the existing `footer-shop`, `footer-trade`, `footer-help` and keep every link they hold today (they hold three links the mock-up does not show: All products, Trade accounts, Contact us).

## Home (`templates/index.json`)

Order: hero, in-stock strip (part of the hero section), trust strip, shop by product, steps, trade band.

### Hero (`sections/home-matcher.liquid`, rewritten; `assets/home-matcher.js`; new `assets/swatch-fan.js`)

Full-width Slate band. Two columns at 1440: left 5/12, right 5/12, gap between.

Left column:

- H1 "ColorFill to match any laminate" (white, Montserrat 800, about 44 px at 1440, two lines).
- Paragraph "Type the laminate you are fitting. Get its ColorFill and TopSeal colour, ready to order." (white at 85%).
- Search: one white field 56 px tall, 8 px radius, search icon, placeholder "Laminate name or code", and inside its right end an ink button "Find match". Label "Laminate name or code" is visually hidden but present.
- "Try" row: the word "Try" then three outline pills on Slate: "Halifax Oak", "White Cement", "F274" (a section setting, comma-separated; each must return at least one result or it is not rendered). Clicking one fills the field and runs the search.
- Hairline, then a stat row: the number of laminates that have a ColorFill code (computed, not typed; 299 today) in Montserrat 800 about 28 px, beside "laminates matched" (bold) over the brand line. The brand line is computed: the five brands with the most laminates, then "and N more brands" when there are more ("Formica, Laminex, Prime, Wilsonart, Egger and four more brands"; numbers under ten as words).

Results (not in the mock-up): typing two or more characters shows up to five rows in a white panel directly under the search field, pushing the "Try" row and stat row down. Each row: `sm` chip, laminate name, brand and code, "ColorFill CF256", "TopSeal TS290017", and Add / "Sold out" / "Not stocked" exactly as the live rows behave (same classifier, same refusal handling). Below the rows a link "Open the full colour matcher". No results: "No laminate matches that. Open the full colour matcher". "Find match" and Enter with JavaScript run the same search and move focus to the first result; without JavaScript the form submits to `/pages/colour-matcher?q=…`. When a result row for an in-stock colour is hovered or focused, the fan brings that colour to the front.

Right column: the swatch fan, with the selected-colour bar under it.

Proportions follow the owner's image (`home.png`): two equal columns 56 px apart, heading 56 px on two lines, search field about 67 px tall, a front card 219 px wide with four cards showing each side. Where a size in this section differs, the image wins.

### The swatch fan

What it is: the ColorFill colours that are in stock, as `lg` swatch cards hung on one ring through their holes, fanned out like a laminate sample deck. One card is in front, upright, with its name and code on it. Up to five cards show on each side behind it, each rotated a further step about the ring. The remaining cards are tucked behind and invisible. A light metal ring sits at the top of the front card, through the hole. Because every card pivots on its hole, one Slate circle drawn at the pivot above all cards is the hole for the whole deck.

Geometry at 1440 (scale everything from one `--fan-card-w` custom property): card 250 × 334 px; pivot at the hole centre; step 11° per position; visible positions −5 to +5; positions beyond ±5 sit at ±60° with opacity 0. Depth falls with distance from the front; at equal distance the left card is above the right one. Each step back darkens a card very slightly (a black overlay up to about 18% at position 5) so the deck reads as depth, not as a flat rosette. The fan block is about 620 px wide and 440 px tall; it must not overflow the hero or cover the left column.

Selected-colour bar (white card, 8 px radius, shadow, centred under the fan, between two round outline arrow buttons): name (bold), "ColorFill CF081" and a green "In stock", the price of the variant Add will add through `money_with_currency`, and a red "Add" button. Add uses the same variant choice and add path as the result rows (Outer for a B2B buyer in a market with outers only, Single otherwise) and reports refusals in the bar.

Model: the colours form a ring list. A single number `position` (a float) says which colour is in front. Card `i` has offset `d = wrap(i − position)` into the range −N/2..N/2, and everything about the card (rotation, depth, shade, opacity, label opacity) is a pure function of `d`. Changing the front colour means animating `position` to a new whole number by the shortest way round. Because `d` is continuous, a card that travels from one side to the other passes through the front, as a real deck would, and cards never pop between layers except at the instant their depths cross while both are moving.

Motion:

- One spring drives `position` (critically damped or just under: no visible bounce beyond a 1 to 2% settle; settle time about 550 to 700 ms for one step, never more than 900 ms for five). Retargeting mid-flight keeps the current velocity; nothing restarts or snaps.
- Only `transform` and `opacity` change per frame, on elements promoted to their own layers. No layout, no paint-triggering property, no `box-shadow` or `filter` animation, no per-frame DOM reads. The shade overlay animates by opacity.
- One `requestAnimationFrame` loop that runs only while something is moving and stops at rest. It pauses when the fan is off screen (IntersectionObserver) or the tab is hidden.
- Load: the deck starts closed (all cards at 0°) and opens once to its fanned state when it first enters the viewport, with the same spring and a 20 ms stagger from front to back. This is the page's one unprompted motion.
- `prefers-reduced-motion: reduce`: no opening animation, no spring, no lean; a change of colour is an immediate state change with a 120 ms opacity crossfade of the label.

Pointer behaviour (fine pointers):

- Hovering a side card with intent (the pointer rests on it for 90 ms, moving less than 6 px) brings that card to the front. After a change, hover is ignored until the pointer has moved at least 8 px from where it was when the change was triggered; this stops the deck running away as new cards arrive under a still pointer.
- While the pointer is over the fan, the whole deck leans toward it by at most 3° and shifts at most 6 px, eased with a lerp in the same frame loop, returning to rest when the pointer leaves. The lean is applied to the deck container, not per card.
- Clicking any visible card brings it to the front; clicking the front card opens that colour's product page (it is a link with the colour's name).
- The arrow buttons step one colour. Holding is not repeated.

Touch: tap a side card to bring it forward; a horizontal drag on the fan scrubs `position` directly (1 step per 56 px), then the spring settles on the nearest colour with the release velocity; vertical drags scroll the page (`touch-action: pan-y`).

Keyboard and assistive tech: the fan is one group labelled "ColorFill colours in stock". Arrow buttons are real buttons ("Previous colour", "Next colour"). Left and right arrow keys step while focus is inside the group. The selected-colour bar is an `aria-live="polite"` region that announces "Soft White, ColorFill CF081, in stock, $13.38 NZD" after the change settles (not on every frame). Side cards are not in the tab order; the front card link, the arrows and Add are.

No JavaScript: the server renders the front card, the side cards at their resting angles with CSS only, and the selected-colour bar as a link to the range. No arrows.

Initial front colour: a section setting holds a preferred colour code (default `CF081`); if it is not in stock the first in-stock colour is used. Order of the deck: mixed, as in the owner's image, so neighbouring cards contrast. It is dealt from the colours in order of lightness, two fifths of the range apart, and is the same on every render.

Code shape: `assets/swatch-fan.js` exports pure functions for unit tests (`wrapOffset`, `cardState(d)` returning rotation, depth, shade, opacity and label opacity, `shortestTarget`, `springStep`, `hoverIntent`) and one custom element that owns the loop. No library.

### In-stock strip

A second Slate row under the hero, separated by a hairline at 10% white: "**22 of 41 ColorFill colours in stock today.** 19 more are due back." left, link "See the whole range" right. Numbers computed. The second sentence is a section setting with `[count]` substituted; when blank it is omitted. With every colour in stock: "All 41 ColorFill colours in stock today."

### Shop by product (`sections/home-product-lines.liquid`)

Heading "Shop by product" left; right, small muted "Prices exclude GST, which is added at checkout" (from the tax note snippet's sentence form, so it follows the market). Six cards, three per row at 1440: image well (Surface, 8 px radius, ratio about 8:5, product image centred at about 55% of the well height, no border), then a row with the line name (Montserrat 800) left and "From $13.38 NZD" right (bold, computed as now), then one line of description. The whole card is one link; hover lifts the image 4 px and darkens the well slightly (120 ms). Descriptions:

- ColorFill: "Colour-matched joint sealant and laminate repair, in 41 colours." (count computed)
- TopSeal: "Colour-matched adhesive and sealant for upstands and splashbacks."
- MitreBond: "Two-part rapid adhesive for mitres. Bonds in seconds."
- Bolts and rods: "EasiBolt worktop connectors, compact bolts and hot rods."
- Jigs: "Worktop, drainer and butler sink jigs for accurate joints."
- Cleaners: "Daily, gloss and super matte laminate cleaners."

### Steps (`sections/home-steps.liquid`, new)

Hairline above. Heading "One joint, three steps" left, link "How to use ColorFill" right (to `/pages/about-colorfill`). Three columns, each a 32 px outline circle with the number, a bold title and a muted line:

1. "Look up the laminate" / "By name, range or code, on this page or in the full colour matcher."
2. "Get both codes" / "Each laminate lists its ColorFill for the joint and its TopSeal for the upstand."
3. "Add them to the cart" / "Or type the codes straight into the quick order pad."

It is an ordered list in markup.

### Trade band (`sections/home-trade-band.liquid`)

Surface band. Left: H2 "Trade accounts for benchtop fabricators", a 64 × 3 px red rule, then buttons "Apply for an account" (ink) and "Log in" (outline). Right: three columns, bold title over muted text:

- "Your pricing, applied" / "Account pricing shows on every page once you are signed in."
- "One invoice a month" / "Order as often as you need and settle it in one payment. Add your purchase order number at checkout."
- "Order by code" / "Type the codes you already know into the quick order pad and add a whole job in one go."

Signed-in B2B behaviour of the buttons stays as it is today.

## Range page (`sections/colour-range.liquid`, `assets/colour-range.js`; templates `collection.colorfill.json`, `collection.topseal.json`)

1. **Hero band** (Slate): breadcrumb (Home / ColorFill), H1 the collection title, a description (section setting; ColorFill: "Colour-matched joint sealant and laminate repair. 41 colours, as a 25 g tube or a boxed kit with solvent and spatula." with the count computed), then "**From $13.38 NZD** per tube, excluding GST" (lowest price computed, unit word a setting, tax words from the snippet). Right, vertically centred: a white card link "Know your codes?" / "Type them into the quick order pad" with a red list icon and a chevron, to `/pages/order-pad`.
2. **Filter bar** (Ground, hairline below, sticks under the header while the grid scrolls): a filter field "Filter by colour name or code", family pills "All 41", "Whites and creams", "Greys", "Oaks and browns", "Darks" (existing families and logic; a family with no colours is not shown), and at the right a two-part segmented control "Tube" | "Boxed kit". The control appears only when the range's products have a Format option with two values; it sets which format Add adds and which price shows, and is remembered for the visit (`sessionStorage`).
3. **In stock**: heading "22 colours in stock" (computed, follows the filter: "5 colours in stock"), right "Tube 25 g, **$13.38 NZD** each" (follows the control). Grid of six per row at 1440: `md` swatch card as a link to the colour, then under it the name (bold) and code (muted) left, and right a 40 px round Surface button with a plus, label "Add ColorFill Black, CF402". After an add the button turns ink and shows the quantity of that variant in the cart ("2"); pressing again adds one more. Refusals show under the name as now. After the last card, when sold-out colours exist and no filter is active, a Surface tile spanning two columns: "19 more due back" / "Sold out right now. See them below" (links to the next section).
4. **Due back** (Surface band, only when sold-out colours exist): heading "19 colours due back", right link "Ask when a colour is due" (to `/pages/contact`), line "Sold out right now. Open a colour to be told the day it lands.", then five per row of white cards: `sm` chip, name, code, linking to the colour page. The filter applies here too.
5. **Cart bar** (Slate, fixed to the bottom once the cart has items, as now): "**3 items** in your cart, **$40.14 NZD** excluding GST. $209.86 more for free NZ shipping" and a white "View cart" button. The free shipping sentence comes from two section settings (threshold in dollars, default 250; sentence with `[amount]`), shows only when the cart currency is the shop currency, and becomes "Free NZ shipping on this order" at or past the threshold.

The headings say "due back" only when the section setting "Sold-out colours are due back" is on (default on, pending the owner's answer); off, they read "19 more sold out" and "19 colours sold out".

Everything else about the range page stays: all colours listed whatever `?page=` or `filter.*` says, canonical handling, AU outers rule, serial add queue, refusal classifier, empty state.

TopSeal uses the same section: no Format control, unit word "per cartridge", its own description setting.

## Colour page (`templates/product.colorfill.json`, `sections/main-product.liquid` and snippets)

Two columns at 1440 (left 5/12, right 6/12).

Left:

- Breadcrumb Home / ColorFill / Light Stone.
- Gallery: the first slide is a Slate well (8 px radius, ratio about 10:9) holding an `lg` swatch card with the name and code on it, hole showing Slate. Thumbnails below (swatch first, then product photos); choosing a photo shows it in the same well on Surface. Caption "Screen colours vary. Order by code, or check against the laminates listed."
- "Matches these laminates" (existing block, moved under the gallery): rows of laminate name bold, finish muted, brand and code right; then link "Look up another laminate" to the colour matcher.

Right:

- H1: the product title with " – " shown as a space ("ColorFill Light Stone"). Display only; product titles are not changed.
- Line: "Colour-matched joint sealant and laminate repair. Code **CF436**" (sentence a block setting).
- Price (Montserrat 800, about 32 px) with "Excluding GST, added at checkout" beside it.
- "In stock" in green with a tick, followed by the dispatch promise when the trust strip's truck block has a title (same text; one source).
- Format cards: "Tube 25 g" / "The tube alone"; "Boxed kit 25 g" / "Tube, solvent and spatula". Sub-lines come from a small map in the variant options snippet keyed by option value prefix ("Tube", "Boxed kit"); a value without an entry shows no sub-line.
- Pack cards: "Single" with price right and "One tube" below (or "One kit"); "Outer of 9" with price right and "$11.65 NZD each, sealed carton" below (as now).
- Quantity and "Add to cart, $26.76 NZD" (as now).
- Three tick lines: "Free NZ shipping on orders over $250" (setting), "Matched by code to the laminates listed on this page", "Trade account? Log in to see your pricing" (hidden for a signed-in B2B buyer).
- Pickup availability stays, as a fourth compact line in the same style.
- Hairline, then "Finish the job in the same colour" over the existing matching TopSeal card(s).

Below, full width:

- Surface band "ColorFill colours in stock", link "See all 41": twelve per row of `sm` swatch cards with code beneath, the current colour first with an ink outline, in-stock colours only.
- Two columns: "How to use" (text from the product description when it has one, otherwise a template setting) and "Documents": a list with hairlines, name left and type right ("Safety data sheet" PDF, "Technical data sheet" PDF, "Shipping and returns" Page), built from the existing document blocks. A column with nothing to show is omitted and the other takes the width.
- Trust strip.

### Sold out in every variant

The stock line, Format, Pack, quantity, Add and tick lines are replaced by:

- A Surface panel: a grey dot and "Sold out in every pack"; a line "{expected back}. Leave your email and we will tell you the day it lands." where `{expected back}` is the product metafield `custom.expected_back` when present, otherwise the template setting (default "Date to be confirmed"); an email field and an ink button "Tell me when it is back". It is a Shopify contact form (`{% form 'contact' %}`) posting the email with hidden fields naming the colour, code and product URL, returning to the same page; on success the panel reads "Thanks. We will email you the day CF436 lands." Errors show under the field. The message reaches the store's customer email address; staff send the notification by hand.
- "Closest colours in stock" with a right note "Check against your laminate before ordering": four white cards, two per row: `sm` chip, name, "CF119, in stock", and a Surface "Add" button. The four are the in-stock colours nearest to this one by colour difference (CIE76 in Lab, a pure tested function in `assets/unika-colour.js`), computed in the browser from the data the in-stock band already carries. Without JavaScript the block shows a link "See the colours in stock".
- A line "Tube 25 g from $13.38 NZD, boxed kit from $17.35 NZD when back in stock." (computed from the variants; a product with one format names only that).
- "Finish the job in the same colour" as above.

A colour with some variants available keeps the normal layout.

## Responsive (no mock-ups; these are the calls)

- 1024: hero stays two columns with a smaller fan (`--fan-card-w` 200 px, ±4 visible). Range grid four per row; due-back four per row; in-stock band on colour page eight per row.
- 768 and below: hero stacks, text first then fan (card 180 px, ±3 visible, arrows beside the bar). Trust strip two by two. Product cards two per row. Steps stack. Trade band stacks. Footer: brand full width, then two columns.
- 390: fan card 150 px, ±3 visible, the fan block no taller than 300 px; "Try" pills scroll sideways if they do not fit; range grid two per row with the plus button under the name row if the name wraps; filter bar becomes the field, then a sideways-scrolling pill row, then the control full width; colour page single column with the buy bar fixed at the bottom as now; in-stock band six per row.

## Owner facts outstanding

Rendered blank or with the safe wording above until supplied: dispatch promise; phone hours; whether sold-out colours are due back and any dates; the "How to use" text (the mock-up's text makes a coverage claim that needs confirming).

## Rulings recorded at design time

- Flat-rate wording replaced with "Courier rate calculated at checkout below that" (the store has no flat rate).
- Footer keeps the three links added at go-live.
- Pickup availability stays on the colour page.
- Back-in-stock requests use the contact form (no app); staff reply by hand.
- The fan shows in-stock colours only, ordered light to dark.
