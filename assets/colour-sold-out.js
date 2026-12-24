/* A ColorFill colour that is sold out in every pack
   (snippets/colour-sold-out.liquid): fills "Closest colours in stock" from the
   colours in stock listed lower on the page (snippets/colorfill-siblings.liquid)
   that are close enough (data-max-distance, a setting of the section),
   and takes the buyer to the answer after the email form comes back.

   Each card's Add is a colour-matcher-add button. The page has no
   #ColourMatcherVariants map, so this script writes one from the same cells and
   assets/colour-matcher-cart.js, which must load after it, does the adding.
   assets/unika-colour.js must load before it. */
(function () {
  'use strict';

  const SHOWN = 4;

  /* The map colour-matcher-cart.js reads: { code: {id, available} }. */
  function variantMap(colours) {
    const map = {};
    colours.forEach(function (colour) {
      map[colour.code] = { id: Number(colour.variantId), available: true };
    });
    return map;
  }

  /* What Add adds, with its price, when it is not a single tube. "25g" reads
     "25 g", by the same rule as snippets/colour-sold-out.liquid. */
  function packNote(colour) {
    if (/^tube\b/i.test(colour.format) && colour.pack === 'Single') return '';
    return [colour.format.replace(/(\d)(?=[a-z])/gi, '$1 '), colour.pack, colour.price].filter(Boolean).join(', ');
  }

  /* data-max-distance as a limit for nearest(). Anything but a number above 0
     (a setting left blank, or not there) is no limit, not a limit of nothing. */
  function distanceLimit(value) {
    const distance = Number(value);
    return distance > 0 ? distance : undefined;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { variantMap: variantMap, packNote: packNote, distanceLimit: distanceLimit };
    return;
  }

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  // The swatch is the markup of snippets/swatch-card.liquid, size sm.
  function card(colour) {
    const item = element('li', 'u-closest__card');
    const link = element('a', 'u-closest__link');
    link.href = colour.url;

    const swatch = element('span', 'u-swatch u-swatch--sm u-swatch--on-ground');
    swatch.style.setProperty('--swatch', colour.hex);
    swatch.setAttribute('aria-hidden', 'true');
    swatch.appendChild(element('span', 'u-swatch__hole'));

    const text = element('span', 'u-closest__text');
    text.appendChild(element('strong', 'u-closest__name', colour.name));
    text.appendChild(element('span', 'u-closest__meta', colour.code + ', in stock'));
    const note = packNote(colour);
    if (note) text.appendChild(element('span', 'u-closest__meta', note));
    link.append(swatch, text);

    const add = element('button', 'colour-matcher-add', 'Add');
    add.type = 'button';
    add.dataset.code = colour.code;
    add.setAttribute('aria-label', 'Add ColorFill ' + [colour.code, colour.name, note || colour.price].join(', '));

    item.append(link, add);
    return item;
  }

  /* What the shared script leaves to the card after a refused add. Sold out, or
     no more to be had: the card stops saying "in stock". No answer from the cart: the button says "Try
     again" and the reason is only read out, but the buyer may already have the
     colour in the cart, so the card says it too, until the next press. */
  function followRefusals(list) {
    const line = (item) => item.querySelector('.u-closest__lost');
    const cardOf = (code) => Array.from(list.children).find((item) => item.querySelector('[data-code]').dataset.code === code);

    document.addEventListener('colour-matcher:refused', function (event) {
      const item = cardOf(event.detail.code);
      const kind = event.detail.failure.kind;
      if (item && (kind === 'soldout' || kind === 'maxed')) item.querySelector('.u-closest__meta').textContent = event.detail.code;
      if (!item || kind !== 'retry') return;
      const lost = line(item) || item.appendChild(element('p', 'u-closest__lost'));
      lost.textContent = event.detail.failure.message;
    });
    list.addEventListener('click', function (event) {
      const add = event.target.closest('.colour-matcher-add');
      if (add) line(add.parentElement)?.remove();
    });
  }

  function fill(block) {
    const cells = document.querySelectorAll('[data-colours-in-stock] > li');
    const inStock = Array.from(cells, (cell) => Object.assign({}, cell.dataset));
    const data = block.dataset;
    const closest = window.UnikaColour.nearest(data.hex, inStock, SHOWN, distanceLimit(data.maxDistance), data.code);
    if (!closest.length) {
      const heading = block.querySelector('[data-closest-heading]');
      // Without a hex nothing was compared, so "no close colour" would be a guess.
      if (data.hex) heading.textContent = heading.dataset.noneText;
      block.setAttribute('data-none', '');
      return;
    }
    const list = block.querySelector('[data-closest-list]');
    list.replaceChildren.apply(list, closest.map(card));
    followRefusals(list);

    const map = element('script');
    map.type = 'application/json';
    map.id = 'ColourMatcherVariants';
    map.textContent = JSON.stringify(variantMap(closest));
    block.appendChild(map);
  }

  // Not in a quick view, which leaves the block out.
  const block = document.querySelector('[data-closest-colours]');
  if (block && !block.closest('quick-add-modal')) fill(block);

  // Back from the form: focus the thanks, or the field with its error. Going to
  // the anchor in the URL takes focus away, and may happen up to the load event.
  const answer = document.querySelector('[data-back-in-stock-focus]');
  if (answer) {
    const focusAnswer = () => window.setTimeout(() => answer.focus({ preventScroll: true }), 0);
    if (document.readyState === 'complete') focusAnswer();
    else window.addEventListener('load', focusAnswer, { once: true });
  }
})();
