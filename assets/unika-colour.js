/* Pure helpers for the colour search and colour pickers. No DOM access, so
   they run under node --test (tests/js/unika-colour.test.mjs). */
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

  var api = { colourFamily: colourFamily, matchLaminates: matchLaminates, escapeText: escapeText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.UnikaColour = api;
})();
