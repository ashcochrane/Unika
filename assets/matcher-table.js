/**
 * The colour matcher page's table (sections/metaobject-datatable.liquid):
 * DataTables for paging and sorting, with a search that finds a laminate by the
 * same fields as the home page's (UnikaColour.matchLaminates), its own code
 * among them, which the table has no column for.
 *
 * Load after datatables.js and assets/unika-colour.js.
 */
(function () {
  'use strict';

  /* What matchLaminates() reads of a table row. The laminate's own code is on
     the row, the rest are in its cells: range, name, ColorFill code and, after
     Order, colour and stock, TopSeal code. */
  function laminateRow(tr) {
    const text = function (index) {
      const cell = tr.cells[index];
      return cell ? cell.textContent.trim() : '';
    };
    return { n: text(1), r: text(0), s: tr.dataset.range || '', c: tr.dataset.laminateCode || '', cf: text(2), ts: text(6) };
  }

  /* The positions of the rows that answer the query, as a Set, or null when it
     is blank and every row stays. Pure, as is laminateRow: they run under
     node --test (tests/js/matcher-table.test.mjs). */
  function matchingRows(rows, query, matchLaminates) {
    if (!query.trim()) return null;
    const matches = new Set(matchLaminates(rows, query, rows.length));
    const positions = new Set();
    rows.forEach(function (row, position) {
      if (matches.has(row)) positions.add(position);
    });
    return positions;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { laminateRow: laminateRow, matchingRows: matchingRows };
    return;
  }

  const element = document.getElementById('colour-matcher-table');
  if (!element || !window.DataTable) return;

  // Read before DataTables takes the rows of the other pages out of the table.
  const rows = Array.from(element.tBodies[0].rows, laminateRow);
  let found = null;

  // DataTables' own search box looks only at what the cells show, so this
  // stands in its place.
  const search = document.createElement('div');
  search.className = 'dt-search';
  search.innerHTML =
    '<label class="visually-hidden" for="colour-matcher-search">Search a laminate, range or code</label>' +
    '<svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none"' +
    ' stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
    '<circle cx="11" cy="11" r="7"/><path d="M16.2 16.2L21 21"/></svg>' +
    '<input class="dt-input u-input" type="search" id="colour-matcher-search"' +
    ' placeholder="Search a laminate, range or code" autocomplete="off" spellcheck="false">';
  const input = search.querySelector('input');
  input.setAttribute('aria-controls', element.id);
  // The home page's no-JS matcher form lands here as ?q=<laminate>.
  input.value = (new URLSearchParams(window.location.search).get('q') || '').trim();

  const table = new window.DataTable(element, {
    layout: {
      topStart: search,
      topEnd: 'pageLength',
      bottomStart: 'info',
      bottomEnd: { paging: { type: 'simple_numbers', buttons: 5 } },
    },
    language: {
      lengthMenu: 'Show _MENU_',
      info: 'Showing _START_ to _END_ of _TOTAL_ laminates',
      infoEmpty: 'No laminates to show',
      infoFiltered: '(from _MAX_)',
      zeroRecords: 'Nothing matches that. Try part of the name, or a code.',
    },
  });
  const length = element.closest('.dt-container').querySelector('.dt-length select');
  if (length) length.classList.add('u-input');
  table.search.fixed('laminates', function (text, data, index) {
    return !found || found.has(index);
  });

  function update() {
    found = matchingRows(rows, input.value, window.UnikaColour.matchLaminates);
    table.draw();
  }

  input.addEventListener('input', update);
  if (input.value) update();
})();
