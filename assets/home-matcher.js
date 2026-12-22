/**
 * Home colour matcher: search every laminate as the customer types and show up
 * to three matches, each with its ColorFill and TopSeal code and an Add button
 * when that ColorFill is stocked.
 *
 * The laminate data is fetched from /?section_id=laminate-data on the field's
 * first focus. Until it has loaded, or if the request fails, the form submits
 * to the colour matcher page as it does without scripts.
 *
 * Add buttons carry the class colour-matcher-add; assets/colour-matcher-cart.js
 * adds them to the cart by event delegation. Result text is set with
 * textContent only.
 */
(function () {
  'use strict';

  var root = document.querySelector('[data-u-matcher]');
  if (!root || !window.UnikaColour) return;

  var LIMIT = 3;
  var HEX = /^#[0-9a-f]{6}$/i;

  var form = root.querySelector('[data-u-match-form]');
  var input = root.querySelector('[data-u-match-input]');
  var list = root.querySelector('[data-u-match-results]');
  var none = root.querySelector('[data-u-match-none]');
  var failed = root.querySelector('[data-u-match-failed]');
  var status = root.querySelector('[data-u-match-status]');

  var variants = readVariants();
  var rows = null;
  var loading = null;

  function readVariants() {
    var el = document.getElementById('ColourMatcherVariants');
    if (!el) return {};
    try {
      return JSON.parse(el.textContent) || {};
    } catch (error) {
      console.error('[home-matcher] variant map is not valid JSON', error);
      return {};
    }
  }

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
          return row;
        });
        failed.hidden = true;
        render();
      })
      .catch(function (error) {
        // Leave rows null so the form keeps submitting to the colour matcher
        // page, and clear loading so the next keystroke tries again.
        console.error('[home-matcher] could not load laminates', error);
        loading = null;
        list.replaceChildren();
        none.hidden = true;
        failed.hidden = false;
        status.textContent = "Couldn't load the laminate list.";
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
    var line = el('div');
    line.appendChild(el('span', 'u-match__key', label));
    line.appendChild(document.createTextNode(' '));
    line.appendChild(el('strong', null, code));
    return line;
  }

  function resultRow(row) {
    var item = el('li', 'u-match');

    var chip = el('span', 'u-chip');
    chip.setAttribute('aria-hidden', 'true');
    if (HEX.test(row.cfh || '')) chip.style.setProperty('--chip', row.cfh);
    item.appendChild(chip);

    var text = el('div');
    text.appendChild(el('div', 'u-match__name', row.n));
    text.appendChild(
      el(
        'div',
        'u-match__range',
        [row.r, row.c].filter(Boolean).join(', ')
      )
    );
    item.appendChild(text);

    var codes = el('div', 'u-match__codes');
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
      item.appendChild(el('span', 'u-match__none-stocked', 'Not stocked'));
    }

    return item;
  }

  function render() {
    if (!rows) return;
    var query = input.value;
    var hits = window.UnikaColour.matchLaminates(rows, query, LIMIT);

    list.replaceChildren.apply(list, hits.map(resultRow));
    var noMatch = hits.length === 0 && query.trim() !== '';
    none.hidden = !noMatch;

    if (query.trim() === '') status.textContent = '';
    else if (noMatch) status.textContent = 'No laminate matches that.';
    else status.textContent = hits.length === 1 ? '1 laminate shown' : hits.length + ' laminates shown';

    // colour-matcher-cart.js marks out-of-stock Add buttons on this event.
    document.dispatchEvent(new Event('draw.dt'));
  }

  input.addEventListener('focus', load, { once: true });
  input.addEventListener('input', function () {
    if (rows) render();
    else load();
  });

  form.addEventListener('submit', function (event) {
    // With the laminates loaded the results are already on the page.
    if (rows) event.preventDefault();
  });

  // Keep the header's cart count in step after an Add.
  document.addEventListener('colour-matcher:added', function () {
    var bubble = document.getElementById('cart-icon-bubble');
    if (!bubble) return;
    var base = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    fetch(base + '?sections=cart-icon-bubble')
      .then(function (response) {
        return response.json();
      })
      .then(function (sections) {
        var html = sections && sections['cart-icon-bubble'];
        if (!html) return;
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var fresh = doc.querySelector('.shopify-section');
        if (fresh) bubble.innerHTML = fresh.innerHTML;
      })
      .catch(function () {});
  });
})();
