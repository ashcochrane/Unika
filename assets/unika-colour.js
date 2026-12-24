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

  /* WCAG relative luminance of #rrggbb. */
  function luminance(hex) {
    var weights = [0.2126, 0.7152, 0.0722];
    return weights.reduce(function (sum, weight, i) {
      var c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return sum + weight * (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    }, 0);
  }

  /* Contrast ratio to one decimal, as Shopify's color_contrast filter gives it. */
  function contrast(one, two) {
    var a = luminance(one);
    var b = luminance(two);
    return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10;
  }

  /* Colour of the label printed on a swatch: 'ink' or 'white', whichever reads
     at 4.5:1, or 'black' on the mid tones where neither does. The same rule is
     in snippets/swatch-card.liquid. Ratios are rounded, so 4.5 itself may be a
     touch short and does not count. Anything but #rrggbb shows the pale
     fallback, so its label is ink. */
  function labelTone(hex) {
    var value = String(hex).trim();
    if (!isHex(value)) return 'ink';
    if (contrast(value, '#1a1c22') > 4.5) return 'ink';
    if (contrast(value, '#ffffff') > 4.5) return 'white';
    return 'black';
  }

  /* How well a laminate answers a lower-case query, 0 best, or -1 for not at
     all: 0 the exact name or code, 1 a name that starts with it, 2 the query
     as typed within "name range code", 3 every word of it somewhere, the
     ColorFill and TopSeal codes included, in any order. */
  function matchRank(row, needle) {
    var fields = [row.n, row.r, row.c, row.cf, row.ts].map(function (field) {
      return String(field || '').toLowerCase();
    });
    var name = fields[0];
    var isExact = [name].concat(fields.slice(2)).indexOf(needle) !== -1;
    if (isExact) return 0;
    if (name.indexOf(needle) === 0) return 1;
    if (fields.slice(0, 3).join(' ').indexOf(needle) !== -1) return 2;
    // The range as stored too, where the page shows it as another brand name.
    var text = fields.concat(String(row.s || '').toLowerCase()).join(' ');
    var hasAll = needle.split(/\s+/).every(function (word) {
      return text.indexOf(word) !== -1;
    });
    return hasAll ? 3 : -1;
  }

  /* Rows are {n: name, r: brand, s: range as stored, c: code,
     cf: ColorFill code, ts: TopSeal code,
     stocked: boolean}. A blank query lists the stocked rows; otherwise the best
     matches (matchRank) come first. Where they tie the stocked rows lead, and
     then it is the rows' own order. */
  function matchLaminates(rows, query, limit) {
    var needle = String(query).trim().toLowerCase();
    if (!needle) {
      return rows
        .filter(function (row) {
          return row.stocked === true;
        })
        .slice(0, limit);
    }
    // Two lists a rank: its stocked rows, then the others.
    var ranks = [[], [], [], [], [], [], [], []];
    rows.forEach(function (row) {
      var rank = matchRank(row, needle);
      if (rank !== -1) ranks[rank * 2 + (row.stocked === true ? 0 : 1)].push(row);
    });
    return [].concat.apply([], ranks).slice(0, limit);
  }

  function isHex(hex) {
    return /^#[0-9a-f]{6}$/i.test(String(hex).trim());
  }

  /* CIE Lab [L, a, b] of #rrggbb, for the D65 white of sRGB. */
  function hexToLab(hex) {
    var value = String(hex).trim();
    var rgb = [1, 3, 5].map(function (at) {
      var c = parseInt(value.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    var f = [
      (0.4124564 * rgb[0] + 0.3575761 * rgb[1] + 0.1804375 * rgb[2]) / 0.95047,
      0.2126729 * rgb[0] + 0.7151522 * rgb[1] + 0.072175 * rgb[2],
      (0.0193339 * rgb[0] + 0.119192 * rgb[1] + 0.9503041 * rgb[2]) / 1.08883,
    ].map(function (t) {
      return t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
    });
    return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
  }

  /* The n candidates ({hex, code, ...}) nearest to hex by CIE76, the straight
     line between two colours in Lab, nearest first and in the order given
     where they tie. With maxDistance, none further than that is given. Those
     without a #rrggbb hex are left out, and so is the colour itself when its
     code is given: another colour may share its hex and is then the best match
     there is. A hex that is not #rrggbb has none. */
  function nearest(hex, candidates, n, maxDistance, code) {
    if (!isHex(hex)) return [];
    var from = hexToLab(hex);
    return candidates
      .filter(function (candidate) {
        return isHex(candidate.hex) && (!code || candidate.code !== code);
      })
      .map(function (candidate) {
        var to = hexToLab(candidate.hex);
        return { candidate: candidate, distance: Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]) };
      })
      .filter(function (entry) {
        return maxDistance === undefined || entry.distance <= maxDistance;
      })
      .sort(function (one, two) {
        return one.distance - two.distance;
      })
      .slice(0, n)
      .map(function (entry) {
        return entry.candidate;
      });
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
     for anything else. Other statuses (network, 5xx) are "retry";
     the item may be in the cart all the same. */
  function addFailure(status, body) {
    if (status !== 422) {
      return { kind: 'retry', message: 'The cart did not answer. Check your cart before trying again.' };
    }
    var message = (body && (body.description || body.message)) || 'This colour cannot be added right now.';
    var text = String(message).toLowerCase();
    var kind = 'refused';
    if (text.indexOf('sold out') !== -1) {
      kind = 'soldout';
    } else if (
      /can(no|'|’)t add more|maximum quantity of this item is already in your cart|all \d+ .*in your cart|only \d+ .*(in stock|available)/.test(text)
    ) {
      kind = 'maxed';
    }
    return { kind: kind, message: String(message) };
  }

  /* ---------- Cart requests, shared by the range page and the order pad ---------- */

  /* {variant id: quantity} from the cart's lines, summed per variant. */
  function cartQuantities(items) {
    var out = {};
    (items || []).forEach(function (item) {
      out[item.variant_id] = (out[item.variant_id] || 0) + item.quantity;
    });
    return out;
  }

  /* A JSON request that always resolves, to {status, ok, body}. status is 0 when
     nothing came back within timeout ms, the body included; body is null when
     it is not JSON. */
  function request(fetcher, url, options, timeout) {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, timeout);
    return fetcher(url, Object.assign({}, options, { signal: controller.signal }))
      .then(function (response) {
        return response
          .json()
          .catch(function (error) {
            if (controller.signal.aborted) throw error;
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
        clearTimeout(timer);
        return result;
      });
  }

  /* The cart as it is now, never a stored copy: request()'s {status, ok, body}. */
  function readCart(fetcher, root, timeout) {
    return request(fetcher, root + 'cart.js', { headers: { Accept: 'application/json' }, cache: 'no-store' }, timeout);
  }

  var api = {
    colourFamily: colourFamily,
    labelTone: labelTone,
    matchLaminates: matchLaminates,
    hexToLab: hexToLab,
    nearest: nearest,
    escapeText: escapeText,
    addFailure: addFailure,
    cartQuantities: cartQuantities,
    request: request,
    readCart: readCart,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.UnikaColour = api;
})();
