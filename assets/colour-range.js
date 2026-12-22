/* Colour range page (sections/colour-range.liquid): filter the chip grid by
   name, code and colour family, switch format, and add a colour to the cart.

   Each cell carries, per format, the one variant its Add button adds (the
   Single, or the Outer for an AU trade buyer; Liquid decides) as JSON in
   data-variants. The pure helpers at the top run under node --test
   (tests/js/colour-range.test.mjs). */
(function () {
  'use strict';

  /* Button text: "Add", or "N in cart, add" once that variant is in the cart. */
  function addLabel(inCart) {
    return inCart > 0 ? inCart + ' in cart, add' : 'Add';
  }

  /* colour: {name, family, variants: {format: {code}}}. The query matches the
     name or the code of any format; family 'all' matches every family. */
  function matchesFilter(colour, query, family) {
    if (family !== 'all' && colour.family !== family) return false;
    var needle = String(query || '')
      .trim()
      .toLowerCase();
    if (!needle) return true;
    var codes = Object.keys(colour.variants).map(function (key) {
      return colour.variants[key].code;
    });
    return [colour.name].concat(codes).join(' ').toLowerCase().indexOf(needle) !== -1;
  }

  /* What a cell shows in place of its button for the chosen format:
     {kind: 'add', variant, label, inCart}, or {kind: 'note', label} for a
     sold-out variant ("Sold out") or a colour that does not come in the
     chosen format ("Tube only", "Kit only"). formats: [{key, only}]. */
  function actionFor(colour, format, formats, quantities) {
    var variant = colour.variants[format];
    if (variant) {
      if (!variant.available) return { kind: 'note', label: 'Sold out' };
      var inCart = (quantities && quantities[variant.id]) || 0;
      return { kind: 'add', variant: variant, label: addLabel(inCart), inCart: inCart };
    }
    for (var i = 0; i < formats.length; i++) {
      if (formats[i].key !== format && colour.variants[formats[i].key]) {
        return { kind: 'note', label: formats[i].only };
      }
    }
    return { kind: 'note', label: 'Sold out' };
  }

  /* The line above the grid: how many of the given colours can be added in
     this format, and the price and pack of what Add adds. */
  function summaryText(colours, format) {
    if (!colours.length) return '';
    var addable = colours.filter(function (colour) {
      var variant = colour.variants[format];
      return variant && variant.available;
    });
    if (!addable.length) return 'None of these colours is in stock';
    var first = addable[0].variants[format];
    var count = addable.length === 1 ? '1 colour' : addable.length + ' colours';
    return count + ', ' + first.price + ' ' + first.pack;
  }

  /* [[variantId, quantity], …] from the cart's lines, summed per variant. */
  function cartQuantities(pairs) {
    var out = {};
    (pairs || []).forEach(function (pair) {
      out[pair[0]] = (out[pair[0]] || 0) + pair[1];
    });
    return out;
  }

  var api = {
    addLabel: addLabel,
    matchesFilter: matchesFilter,
    actionFor: actionFor,
    summaryText: summaryText,
    cartQuantities: cartQuantities,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  if (typeof customElements === 'undefined' || customElements.get('colour-range')) return;

  var RESET_DELAY = 2400;

  function readJson(element, fallback) {
    if (!element) return fallback;
    try {
      return JSON.parse(element.textContent || element.value);
    } catch (error) {
      console.error('[colour-range] unreadable JSON', error);
      return fallback;
    }
  }

  customElements.define(
    'colour-range',
    class ColourRange extends HTMLElement {
      connectedCallback() {
        var family = window.UnikaColour ? window.UnikaColour.colourFamily : null;
        this.formats = JSON.parse(this.dataset.formats || '[]');
        this.format = this.dataset.format;
        this.family = 'all';
        this.query = '';
        this.quantities = cartQuantities(readJson(this.querySelector('[data-u-range-cart]'), []));
        this.cells = Array.prototype.map.call(this.querySelectorAll('[data-u-colour]'), function (cell) {
          return {
            cell: cell,
            name: cell.dataset.name,
            // A colour with no known hex (no laminate data) shows under All only.
            family: family && cell.dataset.hex ? family(cell.dataset.hex) : 'none',
            variants: JSON.parse(cell.dataset.variants || '{}'),
          };
        });

        var filter = this.querySelector('[data-u-range-filter]');
        if (filter) {
          filter.addEventListener('input', () => {
            this.query = filter.value;
            this.render();
          });
        }
        this.addEventListener('click', (event) => {
          var familyButton = event.target.closest('[data-u-range-family]');
          var formatButton = event.target.closest('[data-u-range-format]');
          if (familyButton) {
            this.family = familyButton.dataset.uRangeFamily;
            this.render();
          } else if (formatButton) {
            this.format = formatButton.dataset.uRangeFormat;
            this.render();
          }
        });
        this.addEventListener('submit', (event) => {
          var form = event.target.closest('[data-u-colour-form]');
          if (!form) return;
          event.preventDefault();
          this.add(form);
        });

        this.render();
      }

      render() {
        this.querySelectorAll('[data-u-range-family]').forEach((button) => {
          button.setAttribute('aria-pressed', String(button.dataset.uRangeFamily === this.family));
        });
        this.querySelectorAll('[data-u-range-format]').forEach((button) => {
          button.setAttribute('aria-pressed', String(button.dataset.uRangeFormat === this.format));
        });

        var shown = this.cells.filter((colour) => {
          var match = matchesFilter(colour, this.query, this.family);
          colour.cell.hidden = !match;
          if (match) this.renderCell(colour);
          return match;
        });

        var summary = this.querySelector('[data-u-range-summary]');
        if (summary) {
          var text = summaryText(shown, this.format);
          summary.hidden = !text;
          summary.querySelector('[data-u-range-summary-text]').textContent = text;
        }
        var none = this.querySelector('[data-u-range-none]');
        if (none) none.hidden = shown.length > 0;
      }

      renderCell(colour) {
        var cell = colour.cell;
        var action = actionFor(colour, this.format, this.formats, this.quantities);
        var form = cell.querySelector('[data-u-colour-form]');
        var note = cell.querySelector('[data-u-colour-note]');
        var code = cell.querySelector('[data-u-colour-code]');
        var variant = colour.variants[this.format];
        if (code) code.textContent = variant ? variant.code : cell.dataset.code;

        form.hidden = action.kind !== 'add';
        note.hidden = action.kind === 'add';
        if (action.kind !== 'add') {
          note.textContent = action.label;
          return;
        }
        var button = form.querySelector('button');
        form.querySelector('input[name="id"]').value = action.variant.id;
        button.setAttribute('aria-label', 'Add ' + colour.name + ' ' + action.variant.code + ' to cart');
        if (button.dataset.state) return;
        button.textContent = action.label;
        button.classList.toggle('u-button--add', action.inCart === 0);
        button.classList.toggle('u-button--outline', action.inCart > 0);
      }

      add(form) {
        var button = form.querySelector('button');
        if (button.disabled) return;
        var id = Number(form.querySelector('input[name="id"]').value);
        var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
        var sectionId = this.dataset.sectionId;

        button.disabled = true;
        button.dataset.state = 'busy';
        button.textContent = 'Adding';

        fetch(root + 'cart/add.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            items: [{ id: id, quantity: 1 }],
            sections: sectionId,
            sections_url: window.location.pathname + window.location.search,
          }),
        })
          .then(function (response) {
            if (!response.ok) throw new Error('cart/add returned ' + response.status);
            return response.json();
          })
          .then((result) => {
            this.applySection(result.sections && result.sections[sectionId], id);
            delete button.dataset.state;
            button.disabled = false;
            this.render();
            document.dispatchEvent(new CustomEvent('colour-matcher:added', { detail: { variantId: id } }));
          })
          .catch((error) => {
            console.error('[colour-range] add to cart failed', error);
            button.dataset.state = 'error';
            button.textContent = 'Try again';
            window.setTimeout(() => {
              delete button.dataset.state;
              button.disabled = false;
              this.render();
            }, RESET_DELAY);
          });
      }

      // The re-rendered section carries the cart as it now stands: its line
      // quantities and the Slate bar's count and subtotal, formatted by Liquid.
      applySection(html, addedId) {
        if (!html) {
          this.quantities[addedId] = (this.quantities[addedId] || 0) + 1;
          return;
        }
        var doc = new DOMParser().parseFromString(html, 'text/html');
        this.quantities = cartQuantities(readJson(doc.querySelector('[data-u-range-cart]'), []));
        var freshBar = doc.querySelector('[data-u-range-cartbar]');
        var bar = this.querySelector('[data-u-range-cartbar]');
        if (freshBar && bar) bar.innerHTML = freshBar.innerHTML;
      }
    }
  );
})();
