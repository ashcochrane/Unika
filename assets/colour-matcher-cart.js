/**
 * Colour Matcher — add matched ColorFill products to the cart.
 *
 * Reads a { code: {id, available, title, price, note} } map rendered by Liquid
 * (snippets/variant-code-map.liquid), or built by assets/colour-sold-out.js on
 * a sold-out colour's page, and posts to the Cart AJAX API when a
 * row's Add button is clicked. A refused add shows Shopify's reason under the
 * button, read by the same addFailure() as the colour range page
 * (assets/unika-colour.js, which must load first).
 *
 * A reply can be lost after the cart took the item, so what went in is read
 * from the cart: its count for the variant before the add is sent, and again
 * when no answer comes. Risen, the button says "Added"; otherwise it says to
 * check the cart, and the next press looks there before it sends anything.
 *
 * Event delegation is used deliberately: DataTables re-renders rows on paging,
 * search and sort, which destroys any listener bound directly to a button.
 */
(function () {
  'use strict';

  /* What an Add button shows. variant is its entry in the map, or undefined
     when there is none this buyer may add. Then the button shows why, which is
     missing (by default that no product sells the colour), as its only text;
     variant.note names the pack and price when it is not the usual one, and
     shows with the button; failure is the last addFailure() for it;
     phase is 'busy' while that colour is being added and 'added' just after.
     Pure: runs under node --test (tests/js/colour-matcher-cart.test.mjs). */
  function addView(variant, failure, phase, missing) {
    const kind = failure ? failure.kind : '';
    const note = (variant && variant.note) || '';
    const message = failure ? failure.message : note;
    if (!variant) {
      return { label: missing || 'Not stocked', state: 'unstocked', disabled: true, title: '', message: '' };
    }
    if (phase === 'busy') return { label: 'Adding', state: 'busy', disabled: true, title: '', message: note };
    if (phase === 'added') return { label: 'Added', state: 'success', disabled: true, title: '', message: note };
    if (!variant.available || kind === 'soldout') {
      return { label: 'Sold out', state: 'error', disabled: true, title: '', message: message };
    }
    if (kind === 'maxed') {
      return { label: 'No more in stock', state: 'error', disabled: true, title: '', message: message };
    }
    return {
      label: kind === 'retry' ? 'Try again' : 'Add',
      state: '',
      disabled: false,
      title: variant.title ? 'Add ' + variant.title + ' — ' + variant.price : '',
      message: message,
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { addView: addView };
    return;
  }

  // Keep the header's cart count in step after an Add, on any page with Add buttons.
  // Registered before the variant-map check: the colour range page has no map
  // and dispatches colour-matcher:added from assets/colour-range.js.
  document.addEventListener('colour-matcher:added', function () {
    window.refreshCartCount(); // assets/global.js
  });

  // Mark the table's scroll box while columns remain off to the right, for the
  // fade edge in colour-matcher-cart.css. DataTables builds and redraws the
  // table after load, so the mark is refreshed on any change inside it.
  const SCROLL_BOX = '.colour-matcher-wrapper .dt-layout-table .dt-layout-cell';
  function markMore(box) {
    box.toggleAttribute('data-u-more', box.scrollLeft + box.clientWidth < box.scrollWidth - 2);
  }
  let markQueued = false;
  function markAll() {
    if (markQueued) return;
    markQueued = true;
    requestAnimationFrame(function () {
      markQueued = false;
      document.querySelectorAll(SCROLL_BOX).forEach(markMore);
    });
  }
  document.addEventListener(
    'scroll',
    function (event) {
      if (event.target instanceof Element && event.target.matches(SCROLL_BOX)) markMore(event.target);
    },
    true
  );
  window.addEventListener('resize', markAll);
  document.querySelectorAll('.colour-matcher-wrapper').forEach(function (wrapper) {
    new MutationObserver(markAll).observe(wrapper, { childList: true, subtree: true });
  });
  markAll();

  const mapEl = document.getElementById('ColourMatcherVariants');
  if (!mapEl) return;

  let variants;
  try {
    variants = JSON.parse(mapEl.textContent);
  } catch (error) {
    console.error('[colour-matcher] variant map is not valid JSON', error);
    return;
  }

  const RESET_DELAY = 2400;
  // One request that hangs must not leave a button on "Adding".
  const REQUEST_TIMEOUT = 12000;
  // After an add with no answer: time for the store to finish it unseen.
  const LATE_ADD_CHECK = 4000;
  // Everything a button shows is kept per colour code, not on the button: a
  // row drawn again still shows it, and a button that changes colour (the home
  // fan has one for every colour) shows the state of the colour it now holds.
  const failures = {}; // the last refusal
  const busy = {}; // true while the add is being sent
  const added = {}; // the timer that ends "Added"

  // Refusals are read out from here: a row's own line is new to the page when
  // it appears, which screen readers may not announce.
  const announcer = document.createElement('p');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  document.body.appendChild(announcer);

  function announce(text) {
    // Clear first so the same sentence twice is still announced.
    announcer.textContent = '';
    window.setTimeout(function () {
      announcer.textContent = text;
    }, 50);
  }

  function setState(button, text, state) {
    button.textContent = text;
    if (state) {
      button.dataset.state = state;
    } else {
      delete button.dataset.state;
    }
  }

  function showMessage(button, text) {
    const row = button.parentElement;
    if (!row) return;
    let line = row.querySelector('.colour-matcher-message');
    if (!line && !text) return;
    if (!line) {
      line = document.createElement('p');
      line.className = 'colour-matcher-message';
      row.appendChild(line);
    }
    line.textContent = text;
    line.hidden = !text;
  }

  /**
   * The Colour Matcher covers the full Unika ColorFill range, but only part of
   * it is stocked here. Marking unstocked rows up front is more honest than
   * letting someone click and be told no.
   */
  function refresh(button) {
    const code = button.dataset.code;
    const phase = busy[code] ? 'busy' : added[code] ? 'added' : '';
    const view = addView(variants[code], failures[code], phase, mapEl.dataset.missing);
    if (!button.dataset.name) button.dataset.name = button.getAttribute('aria-label') || '';
    setState(button, view.label, view.state);
    button.disabled = view.disabled;
    button.title = view.title;
    // The accessible name starts with what the button shows.
    const note = (variants[code] && variants[code].note) || '';
    if (view.label === 'Add') button.setAttribute('aria-label', button.dataset.name + (note ? ', ' + note : ''));
    else button.setAttribute('aria-label', view.label + ', ColorFill ' + code);
    showMessage(button, view.message);
  }

  function refreshAll() {
    document.querySelectorAll('.colour-matcher-add').forEach(refresh);
  }

  const shared = window.UnikaColour;
  const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
  const fetcher = window.fetch.bind(window);

  /* How many of a variant the cart holds now, or null when it cannot be read. */
  function inCart(id) {
    return shared.readCart(fetcher, root, REQUEST_TIMEOUT).then(function (result) {
      return result.ok && result.body ? shared.cartQuantities(result.body.items)[id] || 0 : null;
    });
  }

  /* Whether the add that got no answer is in the cart after all. before is the
     count when it was sent; without one, nothing was sent. */
  function landed(failure, quantity) {
    return Boolean(failure) && failure.before >= 0 && quantity > failure.before;
  }

  function showAdded(code) {
    delete busy[code];
    delete failures[code];
    added[code] = window.setTimeout(function () {
      delete added[code];
      refreshAll();
    }, RESET_DELAY);
    refreshAll();
    document.dispatchEvent(
      new CustomEvent('colour-matcher:added', { detail: { code: code, variant: variants[code] } })
    );
  }

  function showRefused(code, status, failure) {
    delete busy[code];
    console.error('[colour-matcher] add to cart refused', status, failure.message);
    failures[code] = failure;
    // Every button with this colour, not only the one pressed.
    refreshAll();
    announce('ColorFill ' + code + ': ' + failure.message);
    // For a page whose button has moved on to another colour (the home fan).
    document.dispatchEvent(
      new CustomEvent('colour-matcher:refused', { detail: { code: code, failure: failure } })
    );
  }

  /* Look once more, later, for an add given up on, unless it has been pressed
     again or settled since. */
  function checkLate(code, failure) {
    window.setTimeout(function () {
      if (failures[code] !== failure || busy[code]) return;
      inCart(variants[code].id).then(function (quantity) {
        if (failures[code] !== failure || busy[code] || !landed(failure, quantity)) return;
        showAdded(code);
        announce('ColorFill ' + code + ': Added');
      });
    }, LATE_ADD_CHECK);
  }

  async function sendAdd(code) {
    const id = variants[code].id;
    const before = await inCart(id);
    if (before === null) {
      // Nothing was sent. An earlier add may still be waiting to be found.
      const earlier = failures[code];
      const failure = shared.addFailure(0, null);
      if (earlier && earlier.before >= 0) failure.before = earlier.before;
      showRefused(code, 0, failure);
      return;
    }
    if (landed(failures[code], before)) {
      showAdded(code);
      return;
    }

    const result = await shared.request(
      fetcher,
      root + 'cart/add.js',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ items: [{ id: id, quantity: 1 }] }),
      },
      REQUEST_TIMEOUT
    );
    // Only the cart's own JSON says so: any other page may come with a 200.
    if (result.ok && result.body) {
      showAdded(code);
      return;
    }
    const failure = shared.addFailure(result.status, result.body);
    if (failure.kind === 'retry') {
      failure.before = before;
      if (landed(failure, await inCart(id))) {
        showAdded(code);
        return;
      }
    }
    showRefused(code, result.status, failure);
    if (failure.kind === 'retry') checkLate(code, failure);
  }

  function addToCart(button) {
    const code = button.dataset.code;
    // One add of a colour at a time, whichever of its buttons is pressed.
    if (!variants[code] || busy[code]) return;

    busy[code] = true;
    window.clearTimeout(added[code]);
    delete added[code];
    refreshAll();
    sendAdd(code).catch(function (error) {
      showRefused(code, String(error), shared.addFailure(0, null));
    });
  }

  refreshAll();

  // DataTables rebuilds rows on paging, search and sort, so refresh after each draw.
  document.addEventListener('draw.dt', refreshAll);
  if (window.jQuery) window.jQuery(document).on('draw.dt', refreshAll);

  document.addEventListener('click', function (event) {
    const button = event.target.closest('.colour-matcher-add');
    if (button && !button.disabled) addToCart(button);
  });
})();
