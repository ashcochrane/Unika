/* Pure helpers for the colour search, the colour pickers and their Add
   buttons. No DOM access, so they run under node --test (tests/js/unika-colour.test.mjs). */
(function () {
  'use strict';

  /* Rough family of a #rrggbb colour: white, grey, oak (warm) or dark. */
  function colourFamily(hex) {
    var value = String(hex).replace('#', '');
    var r = parseInt(value.slice(0, 2), 16);
    var g = parseInt(value.slice(2, 4), 16);
    var b = parseInt(value.slice(4, 6), 16);
    var l = (r + g + b) / 765;
    if (l > 0.84) return 'white';
    if (l < 0.42) return 'dark';
    return r - b > 22 ? 'oak' : 'grey';
  }

  /* Colour of the label printed on a swatch: 'ink' or 'white'. Same brightness
     formula and turning point as snippets/swatch-card.liquid (Shopify's
     color_brightness filter), so server and JS cards agree. At 125 a neutral
     grey contrasts equally with Ink and with white. Anything but #rrggbb shows
     the pale fallback, so its label is ink. */
  function labelTone(hex) {
    var match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex).trim());
    if (!match) return 'ink';
    var r = parseInt(match[1], 16);
    var g = parseInt(match[2], 16);
    var b = parseInt(match[3], 16);
    return (r * 299 + g * 587 + b * 114) / 1000 < 125 ? 'white' : 'ink';
  }

  /* Rows are {n: name, r: range, c: code, stocked: boolean}. A blank query
     lists the stocked rows; otherwise any row whose name, range or code
     contains the query. */
  function matchLaminates(rows, query, limit) {
    var needle = String(query).trim().toLowerCase();
    var out = [];
    for (var i = 0; i < rows.length && out.length < limit; i++) {
      var row = rows[i];
      var hit = needle
        ? [row.n, row.r, row.c].join(' ').toLowerCase().indexOf(needle) !== -1
        : row.stocked === true;
      if (hit) out.push(row);
    }
    return out;
  }

  function escapeText(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* Why cart/add.js refused, from its status and JSON body. A 422 carries
     Shopify's own sentence in description: "soldout" when the variant has
     none left, "maxed" when the cart already holds all there is, "refused"
     for anything else. Other statuses (network, 5xx) are "retry". */
  function addFailure(status, body) {
    if (status !== 422) {
      return { kind: 'retry', message: 'The cart did not answer. Try again.' };
    }
    var message = (body && (body.description || body.message)) || 'This colour cannot be added right now.';
    var text = String(message).toLowerCase();
    var kind = 'refused';
    if (text.indexOf('sold out') !== -1) {
      kind = 'soldout';
    } else if (
      /can(no|'|’)t add more|maximum quantity of this item is already in your cart|all \d+ .*in your cart|only \d+ .*(in stock|available)|you can only add/.test(text)
    ) {
      kind = 'maxed';
    }
    return { kind: kind, message: String(message) };
  }

  var api = {
    colourFamily: colourFamily,
    labelTone: labelTone,
    matchLaminates: matchLaminates,
    escapeText: escapeText,
    addFailure: addFailure,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.UnikaColour = api;
})();
