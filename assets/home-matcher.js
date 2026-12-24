/**
 * Home colour matcher: search every laminate as the customer types and show up
 * to five matches under the field, each with its ColorFill and TopSeal code and
 * an Add button when that ColorFill is stocked.
 *
 * The laminate data is fetched from /?section_id=laminate-data on the field's
 * first focus, or when a "Try" pill or Find match needs it. If the request
 * fails, Find match submits the form to the colour matcher page as it does
 * without scripts.
 *
 * Add buttons carry the class colour-matcher-add; assets/colour-matcher-cart.js
 * adds them to the cart by event delegation. Resting on an in-stock row, or
 * focusing it, brings its colour to the front of the swatch fan. Result text is
 * set with textContent only.
 *
 * The functions down to `api` are pure and run under node --test
 * (tests/js/home-matcher.test.mjs).
 */
(function () {
  'use strict';

  var LIMIT = 5;
  var MIN_TYPED = 2;
  var BRANDS_NAMED = 5;
  var NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

  // Ranges in the laminate data that are not simply one brand's name.
  var RANGE_BRANDS = {
    'Formica-laminex': ['Formica', 'Laminex'],
    'ASD-Motivi': ['Motivi'],
  };

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  /* {range: laminates in it} to [{name, count}], one entry per brand. */
  function brandsFromRanges(ranges) {
    var brands = [];
    Object.keys(ranges).forEach(function (range) {
      var name = range.trim();
      if (!name) return;
      (own(RANGE_BRANDS, name) ? RANGE_BRANDS[name] : [name]).forEach(function (brand) {
        var known = brands.find(function (entry) {
          return entry.name === brand;
        });
        if (known) known.count += ranges[range];
        else brands.push({ name: brand, count: ranges[range] });
      });
    });
    return brands;
  }

  /* The brands with the most laminates, then how many more there are. */
  function brandLine(brands) {
    var names = brands
      .slice()
      .sort(function (a, b) {
        return b.count - a.count || a.name.localeCompare(b.name);
      })
      .map(function (brand) {
        return brand.name;
      });
    var more = names.length - BRANDS_NAMED;
    if (more > 0) {
      var count = NUMBER_WORDS[more] || String(more);
      return names.slice(0, BRANDS_NAMED).join(', ') + ' and ' + count + ' more ' + (more === 1 ? 'brand' : 'brands');
    }
    if (names.length < 2) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  /* Typing searches from two characters; asking outright, from one. */
  function shouldSearch(query, asked) {
    return query.trim().length >= (asked ? 1 : MIN_TYPED);
  }

  function matcherLink(url, query) {
    var text = query.trim();
    if (!text) return url;
    return url + (url.indexOf('?') === -1 ? '?' : '&') + 'q=' + encodeURIComponent(text);
  }

  /* What the results panel shows. The link always carries the query: the full
     matcher searches the same fields, and lists every match, not only the first few. */
  function panelState(url, query, searching, loaded, found) {
    return {
      open: searching,
      none: searching && loaded && found === 0,
      failed: searching && !loaded,
      href: matcherLink(url, query),
    };
  }

  /* Which row the pointer has settled on. Feed it every pointer position with
     the row's colour under it (null for none), and again from a timer while
     waiting(); move returns the colour once, when the pointer has stayed on
     that row within slopPx for restMs. A pointer passing over picks nothing.
     The fan's own hover rule (hoverIntent, assets/swatch-fan.js) without the
     parts a list that holds still does not need. */
  function restIntent(opts) {
    var restMs = (opts && opts.restMs) || 90;
    var slopPx = (opts && opts.slopPx) || 6;
    var key = null;
    var anchor = null;
    var fired = false;

    return {
      restMs: restMs,
      move: function (nextKey, x, y, time) {
        var strayed = anchor && Math.hypot(x - anchor.x, y - anchor.y) > slopPx;
        if (nextKey !== key || !anchor || strayed) {
          // Straying about a row already picked does not pick it again.
          fired = fired && nextKey === key;
          key = nextKey;
          anchor = { x: x, y: y, time: time };
          return null;
        }
        if (key === null || fired || time - anchor.time < restMs) return null;
        fired = true;
        return key;
      },
      leave: function () {
        key = null;
        anchor = null;
        fired = false;
      },
      waiting: function () {
        return key !== null && !fired;
      },
    };
  }

  /* Wraps callbacks so that only the one wrapped last does anything: a second
     Enter while the first still waits for the laminates must not draw the rows
     again under the focus the first has just put on them. */
  function latestOnly() {
    var last = 0;
    return function (callback) {
      last += 1;
      var mine = last;
      return function (value) {
        if (mine === last) callback(value);
      };
    };
  }

  var api = {
    brandsFromRanges: brandsFromRanges,
    brandLine: brandLine,
    shouldSearch: shouldSearch,
    matcherLink: matcherLink,
    panelState: panelState,
    restIntent: restIntent,
    latestOnly: latestOnly,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }

  var root = document.querySelector('[data-u-matcher]');
  if (!root) return;

  var brandsEl = root.querySelector('[data-u-brands]');
  if (brandsEl) brandsEl.textContent = brandLine(brandsFromRanges(JSON.parse(brandsEl.dataset.ranges)));

  if (!window.UnikaColour) return;

  var HEX = /^#[0-9a-f]{6}$/i;

  var form = root.querySelector('[data-u-match-form]');
  var input = root.querySelector('[data-u-match-input]');
  var submit = root.querySelector('[data-u-match-submit]');
  var panel = root.querySelector('[data-u-match-panel]');
  var list = root.querySelector('[data-u-match-results]');
  var more = root.querySelector('[data-u-match-more]');
  var none = root.querySelector('[data-u-match-none]');
  var failed = root.querySelector('[data-u-match-failed]');
  var status = root.querySelector('[data-u-match-status]');

  var mapEl = document.getElementById('ColourMatcherVariants');
  // Why a colour with no variant in the map has no Add.
  var missing = (mapEl && mapEl.dataset.missing) || 'Not stocked';
  var variants = readVariants();
  var rows = null;
  var loading = null;

  function readVariants() {
    if (!mapEl) return {};
    try {
      return JSON.parse(mapEl.textContent) || {};
    } catch (error) {
      console.error('[home-matcher] variant map is not valid JSON', error);
      return {};
    }
  }

  /* Resolves to whether the laminates are here. Never rejects. */
  function load() {
    if (loading) return loading;
    loading = fetch(root.dataset.src, { headers: { Accept: 'text/html' } })
      .then(function (response) {
        if (!response.ok) throw new Error('laminate-data returned ' + response.status);
        return response.text();
      })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var data = doc.getElementById('LaminateData');
        if (!data) throw new Error('laminate-data has no #LaminateData');
        rows = JSON.parse(data.textContent).map(function (row) {
          var code = String(row.cf || '')
            .trim()
            .toUpperCase();
          row.cf = code;
          // Stocked means it can be added now: mapped and available.
          var variant = code !== '' && Object.prototype.hasOwnProperty.call(variants, code) ? variants[code] : null;
          row.stocked = Boolean(variant && variant.available);
          row.soldOut = Boolean(variant && !variant.available);
          return row;
        });
        return true;
      })
      .catch(function (error) {
        // Clear loading so the next keystroke tries again.
        console.error('[home-matcher] could not load laminates', error);
        loading = null;
        return false;
      });
    return loading;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function codeLine(label, code) {
    var line = el('span', 'u-find__code');
    line.appendChild(el('span', 'u-find__key', label));
    line.appendChild(document.createTextNode(' '));
    line.appendChild(el('strong', null, code));
    return line;
  }

  function resultRow(row) {
    var item = el('li', 'u-find__row');
    item.tabIndex = -1; // Find match and the pills move focus here
    if (row.stocked) item.dataset.fanCode = row.cf;

    var chip = el('span', 'u-chip');
    chip.setAttribute('aria-hidden', 'true');
    if (HEX.test(row.cfh || '')) chip.style.setProperty('--chip', row.cfh);
    item.appendChild(chip);

    var text = el('div', 'u-find__what');
    text.appendChild(el('div', 'u-find__name', row.n));
    text.appendChild(
      el(
        'div',
        'u-find__range',
        [row.r, row.c].filter(Boolean).join(', ')
      )
    );
    item.appendChild(text);

    var codes = el('div', 'u-find__codes');
    if (row.cf) codes.appendChild(codeLine('ColorFill', row.cf));
    if (row.ts) codes.appendChild(codeLine('TopSeal', row.ts));
    item.appendChild(codes);

    if (row.stocked) {
      var button = el('button', 'colour-matcher-add', 'Add');
      button.type = 'button';
      button.dataset.code = row.cf;
      button.setAttribute('aria-label', 'Add ColorFill ' + row.cf + ' for ' + row.n);
      item.appendChild(button);
    } else {
      item.appendChild(el('span', 'u-find__no-add', row.soldOut ? 'Sold out' : missing));
    }

    return item;
  }

  /* asked: the visitor pressed Find match, Enter or a "Try" pill. */
  function render(asked) {
    var query = input.value;
    var searching = shouldSearch(query, asked);
    var hits = searching && rows ? window.UnikaColour.matchLaminates(rows, query, LIMIT) : [];

    stopRest();
    list.replaceChildren.apply(list, hits.map(resultRow));
    var state = panelState(more.dataset.url, query, searching, rows !== null, hits.length);
    list.hidden = hits.length === 0;
    failed.hidden = !state.failed;
    none.hidden = !state.none;
    more.href = state.href;
    panel.hidden = !state.open;

    if (!searching) status.textContent = '';
    else if (state.failed) status.textContent = failed.textContent;
    else if (state.none) status.textContent = none.textContent;
    else status.textContent = hits.length === 1 ? '1 laminate shown' : hits.length + ' laminates shown';

    // colour-matcher-cart.js puts each Add button's state back on this event.
    document.dispatchEvent(new Event('draw.dt'));
  }

  function search() {
    load().then(function () {
      render(false);
    });
  }

  /* ---------- Rows and the swatch fan ---------- */

  var rest = restIntent();
  var restTimer = 0;

  // The fan is not on the page when no colour is in stock.
  function showInFan(code) {
    var fan = document.querySelector('swatch-fan');
    if (fan && typeof fan.showCode === 'function') fan.showCode(code);
  }

  function rowCode(target) {
    var row = target.closest('[data-fan-code]');
    return row ? row.dataset.fanCode : null;
  }

  function stopRest() {
    window.clearTimeout(restTimer);
    rest.leave();
  }

  function track(code, x, y) {
    window.clearTimeout(restTimer);
    var settled = rest.move(code, x, y, performance.now());
    if (settled) showInFan(settled);
    else if (rest.waiting()) {
      // A pointer at rest sends no events, so look again when the rest is due.
      restTimer = window.setTimeout(function () {
        track(code, x, y);
      }, rest.restMs);
    }
  }

  list.addEventListener('pointermove', function (event) {
    if (event.pointerType !== 'touch') track(rowCode(event.target), event.clientX, event.clientY);
  });
  list.addEventListener('pointerleave', stopRest);
  list.addEventListener('focusin', function (event) {
    var code = rowCode(event.target);
    if (code) showInFan(code);
  });

  /* ---------- Asking ---------- */

  input.addEventListener('focus', load, { once: true });
  input.addEventListener('input', search);

  /* Find match says it is working until the laminates are here. It stays
     focusable, so focus is not lost to the page. */
  function setPending(on) {
    ['aria-busy', 'aria-disabled'].forEach(function (name) {
      if (on) submit.setAttribute(name, 'true');
      else submit.removeAttribute(name);
    });
  }

  var latest = latestOnly();

  /* Search for what is in the field now. done(loaded) runs once the rows are
     drawn, and only if the visitor is still where they asked, inside `asker`,
     with the same query: nobody's focus is taken while they type or read on. */
  function ask(asker, done) {
    var query = input.value;
    setPending(rows === null);
    load().then(
      latest(function (loaded) {
        setPending(false);
        var same = input.value === query;
        render(same);
        if (same && asker.contains(document.activeElement)) done(loaded);
      })
    );
  }

  function focusFirstRow() {
    if (list.firstElementChild) list.firstElementChild.focus();
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!shouldSearch(input.value, true)) {
      input.focus();
      return;
    }
    // Safari does not focus a button that is clicked.
    if (!form.contains(document.activeElement)) submit.focus();
    ask(form, function (loaded) {
      if (loaded) focusFirstRow();
      else form.submit();
    });
  });

  // Each pill is a link to the full matcher; here it is a button that searches
  // in place. The results open above it, so from the keyboard focus goes to
  // them; a pointer is left where it is.
  root.querySelectorAll('[data-u-try]').forEach(function (pill) {
    pill.setAttribute('role', 'button');
    pill.addEventListener('keydown', function (event) {
      if (event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) pill.click();
    });
    pill.addEventListener('click', function (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      var byKeyboard = event.detail === 0;
      input.value = pill.textContent.trim();
      ask(pill, function () {
        if (byKeyboard) focusFirstRow();
      });
    });
  });
})();
