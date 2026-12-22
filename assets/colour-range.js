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
     sold-out variant ("Sold out"), one the cart already holds all the stock of
     ("No more in stock"), or a colour that does not come in the chosen format
     ("Tube only", "Kit only"). formats: [{key, only}]. */
  function actionFor(colour, format, formats, quantities) {
    var variant = colour.variants[format];
    if (variant) {
      if (!variant.available) return { kind: 'note', label: 'Sold out' };
      if (variant.maxed) return { kind: 'note', label: 'No more in stock' };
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

  /* Everything a cell shows: the visible label, an accessible name that starts
     with that label (WCAG 2.5.3) and goes on to name the colour, whether the
     button is outlined, and a message from a refused add. failure is the
     cell's last addFailure() for this variant, or undefined. */
  function cellView(colour, format, formats, quantities, failure) {
    var action = actionFor(colour, format, formats, quantities);
    var variant = colour.variants[format];
    var who = (colour.name + ' ' + (variant ? variant.code : colour.code || '')).trim();
    var message = failure && failure.kind !== 'retry' ? failure.message : '';
    if (action.kind === 'note') {
      return { kind: 'note', label: action.label, who: who, name: action.label + ', ' + who, message: message };
    }
    if (failure && failure.kind === 'retry') {
      return { kind: 'add', label: 'Try again', name: 'Try again, add ' + who, outlined: false, message: '' };
    }
    return {
      kind: 'add',
      label: action.label,
      name: action.label + ' ' + who,
      outlined: action.inCart > 0,
      message: message,
    };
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
      /can(no|'|’)t add more|all \d+ .*in your cart|only \d+ .*(in stock|available)|you can only add/.test(text)
    ) {
      kind = 'maxed';
    }
    return { kind: kind, message: String(message) };
  }

  /* The line above the grid: how many of the given colours can be added in
     this format, and the price and pack of what Add adds. priced is false
     when the line carries no price, so the tax note after it is hidden. */
  function summaryText(colours, format) {
    if (!colours.length) return { text: '', priced: false };
    var addable = colours.filter(function (colour) {
      var variant = colour.variants[format];
      return variant && variant.available && !variant.maxed;
    });
    if (!addable.length) return { text: 'None of these colours is in stock', priced: false };
    var first = addable[0].variants[format];
    var count = addable.length === 1 ? '1 colour' : addable.length + ' colours';
    return { text: count + ', ' + first.price + ' ' + first.pack, priced: true };
  }

  /* [[variantId, quantity], …] from the cart's lines, summed per variant. */
  function cartQuantities(pairs) {
    var out = {};
    (pairs || []).forEach(function (pair) {
      out[pair[0]] = (out[pair[0]] || 0) + pair[1];
    });
    return out;
  }

  /* Adds run one at a time. Each task is chained after the last and its own
     failure is handed to recover, so a throw in one add (in its result handler
     too) neither leaves its button on "Adding" nor stalls the adds after it.
     The returned promise always resolves. */
  function enqueue(queue, task, recover) {
    return Promise.resolve(queue)
      .then(task)
      .catch(function (error) {
        try {
          recover(error);
        } catch (ignored) {
          // recover only resets a button; the queue must keep running regardless.
        }
      });
  }

  var api = {
    enqueue: enqueue,
    addLabel: addLabel,
    matchesFilter: matchesFilter,
    actionFor: actionFor,
    cellView: cellView,
    addFailure: addFailure,
    summaryText: summaryText,
    cartQuantities: cartQuantities,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  if (typeof customElements === 'undefined' || customElements.get('colour-range')) return;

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
        this.failures = {};
        // Adds run one after another, so each response's cart includes every
        // earlier add and an older cart can never overwrite a newer one.
        this.queue = Promise.resolve();
        this.quantities = cartQuantities(readJson(this.querySelector('[data-u-range-cart]'), []));
        this.cells = Array.prototype.map.call(this.querySelectorAll('[data-u-colour]'), function (cell) {
          return {
            cell: cell,
            name: cell.dataset.name,
            code: cell.dataset.code,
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
          var colour = this.cells.find((entry) => entry.cell.contains(form));
          if (colour) this.add(colour, form.querySelector('button'));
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
          var line = summaryText(shown, this.format);
          summary.hidden = !line.text;
          summary.querySelector('[data-u-range-summary-text]').textContent = line.text;
          var tax = summary.querySelector('.price__tax');
          if (tax) tax.hidden = !line.priced;
        }
        var none = this.querySelector('[data-u-range-none]');
        if (none) none.hidden = shown.length > 0;
      }

      renderCell(colour) {
        var cell = colour.cell;
        var variant = colour.variants[this.format];
        var view = cellView(colour, this.format, this.formats, this.quantities, variant && this.failures[variant.id]);
        var form = cell.querySelector('[data-u-colour-form]');
        var note = cell.querySelector('[data-u-colour-note]');
        var code = cell.querySelector('[data-u-colour-code]');
        var message = cell.querySelector('[data-u-colour-message]');
        if (code) code.textContent = variant ? variant.code : colour.code;
        if (message) {
          message.textContent = view.message;
          message.hidden = !view.message;
        }

        form.hidden = view.kind !== 'add';
        note.hidden = view.kind === 'add';
        if (view.kind !== 'add') {
          var label = note.querySelector('[data-u-colour-note-label]');
          var who = note.querySelector('[data-u-colour-note-who]');
          label.textContent = view.label;
          who.textContent = ', ' + view.who;
          // Drop the markup's whitespace so the name reads "Sold out, Brown CF416".
          note.replaceChildren(label, who);
          return;
        }
        var button = form.querySelector('button');
        form.querySelector('input[name="id"]').value = variant.id;
        if (button.dataset.state === 'busy') return;
        button.textContent = view.label;
        button.setAttribute('aria-label', view.name);
        button.classList.toggle('u-button--add', !view.outlined);
        button.classList.toggle('u-button--outline', view.outlined);
      }

      announce(text) {
        var status = this.querySelector('[data-u-range-status]');
        if (!status) return;
        // Clear first so the same sentence twice is still announced.
        status.textContent = '';
        window.setTimeout(() => {
          status.textContent = text;
        }, 50);
      }

      add(colour, button) {
        if (button.dataset.state === 'busy') return;
        var variant = colour.variants[this.format];
        if (!variant) return;
        var who = colour.name + ' ' + variant.code;
        var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
        var sectionId = this.dataset.sectionId;

        button.dataset.state = 'busy';
        button.setAttribute('aria-disabled', 'true');
        button.textContent = 'Adding';
        button.setAttribute('aria-label', 'Adding ' + who);

        var finish = () => {
          delete button.dataset.state;
          button.removeAttribute('aria-disabled');
          this.render();
        };

        var recover = (error) => {
          console.error('[colour-range] add to cart failed', error);
          finish();
          this.announce(who + ': could not be added. Try again.');
        };

        this.queue = enqueue(
          this.queue,
          () =>
            fetch(root + 'cart/add.js', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                items: [{ id: variant.id, quantity: 1 }],
                sections: sectionId,
                sections_url: window.location.pathname + window.location.search,
              }),
            })
              .then((response) =>
                response
                  .json()
                  .catch(() => null)
                  .then((body) => ({ status: response.status, ok: response.ok, body: body })),
              )
              .catch(() => ({ status: 0, ok: false, body: null }))
              .then((result) => {
                if (result.ok) {
                  delete this.failures[variant.id];
                  this.applySection(result.body && result.body.sections && result.body.sections[sectionId], variant.id);
                  finish();
                  this.announce('Added ' + who + '. ' + (this.quantities[variant.id] || 1) + ' in cart.');
                  document.dispatchEvent(
                    new CustomEvent('colour-matcher:added', { detail: { variantId: variant.id } }),
                  );
                  return;
                }
                var failure = addFailure(result.status, result.body);
                console.error('[colour-range] add to cart refused', result.status, failure.message);
                if (failure.kind === 'soldout') variant.available = false;
                if (failure.kind === 'maxed') variant.maxed = true;
                this.failures[variant.id] = failure;
                finish();
                this.announce(who + ': ' + failure.message);
              }),
          recover,
        );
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
    },
  );
})();
