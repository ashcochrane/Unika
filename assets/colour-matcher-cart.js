/**
 * Colour Matcher — add matched ColorFill products to the cart.
 *
 * Reads a { code: {id, available, title, price} } map rendered by Liquid
 * (snippets/variant-code-map.liquid), or built by assets/colour-sold-out.js on
 * a sold-out colour's page, and posts to the Cart AJAX API when a
 * row's Add button is clicked. A refused add shows Shopify's reason under the
 * button, read by the same addFailure() as the colour range page
 * (assets/unika-colour.js, which must load first).
 *
 * Event delegation is used deliberately: DataTables re-renders rows on paging,
 * search and sort, which destroys any listener bound directly to a button.
 */
(function () {
  'use strict';

  /* What an Add button shows. variant is its entry in the map, or undefined
     when there is none this buyer may add, which missing puts in words (by
     default that no product sells the colour); failure is the last addFailure() for it;
     phase is 'busy' while that colour is being added and 'added' just after.
     Pure: runs under node --test (tests/js/colour-matcher-cart.test.mjs). */
  function addView(variant, failure, phase, missing) {
    const kind = failure ? failure.kind : '';
    const message = failure && kind !== 'retry' ? failure.message : '';
    if (!variant) {
      return { label: 'Enquire', state: 'unstocked', disabled: true, title: missing || 'Not stocked', message: '' };
    }
    if (phase === 'busy') return { label: 'Adding', state: 'busy', disabled: true, title: '', message: '' };
    if (phase === 'added') return { label: 'Added', state: 'success', disabled: true, title: '', message: '' };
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
  function refreshCartCount() {
    const bubble = document.getElementById('cart-icon-bubble');
    if (!bubble) return;
    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    fetch(root + '?sections=cart-icon-bubble')
      .then(function (response) {
        if (!response.ok) throw new Error('cart-icon-bubble section returned ' + response.status);
        return response.json();
      })
      .then(function (sections) {
        const html = sections && sections['cart-icon-bubble'];
        if (!html) return;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const fresh = doc.querySelector('.shopify-section');
        if (fresh) bubble.innerHTML = fresh.innerHTML;
      })
      .catch(function (error) {
        console.error('[colour-matcher] cart count refresh failed', error);
      });
  }

  document.addEventListener('colour-matcher:added', refreshCartCount);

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
    if (view.label === 'Add') button.setAttribute('aria-label', button.dataset.name);
    else button.setAttribute('aria-label', view.label + ', ColorFill ' + code);
    showMessage(button, view.message);
  }

  function refreshAll() {
    document.querySelectorAll('.colour-matcher-add').forEach(refresh);
  }

  function addToCart(button) {
    const code = button.dataset.code;
    const variant = variants[code];
    // One add of a colour at a time, whichever of its buttons is pressed.
    if (!variant || busy[code]) return;

    busy[code] = true;
    window.clearTimeout(added[code]);
    delete added[code];
    refreshAll();

    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';

    fetch(root + 'cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ items: [{ id: variant.id, quantity: 1 }] }),
    })
      .then(function (response) {
        return response
          .json()
          .catch(function () {
            return null;
          })
          .then(function (body) {
            return { status: response.status, ok: response.ok, body: body };
          });
      })
      .catch(function () {
        return { status: 0, ok: false, body: null };
      })
      .then(function (result) {
        delete busy[code];
        if (result.ok) {
          delete failures[code];
          added[code] = window.setTimeout(function () {
            delete added[code];
            refreshAll();
          }, RESET_DELAY);
          refreshAll();
          document.dispatchEvent(
            new CustomEvent('colour-matcher:added', { detail: { code: code, variant: variant } })
          );
          return;
        }
        const failure = window.UnikaColour.addFailure(result.status, result.body);
        console.error('[colour-matcher] add to cart refused', result.status, failure.message);
        failures[code] = failure;
        // Every button with this colour, not only the one pressed.
        refreshAll();
        announce('ColorFill ' + code + ': ' + failure.message);
        // For a page whose button has moved on to another colour (the home fan).
        document.dispatchEvent(
          new CustomEvent('colour-matcher:refused', { detail: { code: code, failure: failure } })
        );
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
