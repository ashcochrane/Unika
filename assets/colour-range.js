/* Colour range page (sections/colour-range.liquid): filter the colours by name,
   code and family, switch format, and add a colour to the cart in one press.

   Each colour in stock carries, per format, the one variant its plus button
   adds (Liquid decides: the Single, or the Outer for an AU trade buyer) as JSON
   in data-variants. Quantities and the cart bar come from /cart.js, read once
   on load and again after every add. The pure helpers at the top run under
   node --test (tests/js/colour-range.test.mjs). */
(function () {
  'use strict';

  /* colour: {name, family, codes: [code of each format]}. The query matches the
     name or any code; family 'all' matches every family. */
  function matchesFilter(colour, query, family) {
    if (family !== 'all' && colour.family !== family) return false;
    var needle = String(query || '')
      .trim()
      .toLowerCase();
    if (!needle) return true;
    return [colour.name].concat(colour.codes).join(' ').toLowerCase().indexOf(needle) !== -1;
  }

  /* What the plus adds for a colour in this format: {id, ids, code, price, pack,
     outer, available}, or null when it has nothing for this buyer. wantOuter is
     true for a buyer of outers only, who must never be given a Single. */
  function variantFor(colour, format, wantOuter) {
    var variant = colour.variants[format];
    if (!variant || (wantOuter && !variant.outer)) return null;
    return variant;
  }

  /* Everything a colour in stock shows in this format. {kind: 'add', quantity,
     name, maxed, message}: the button, its accessible name starting with what
     it shows (WCAG 2.5.3), and a reason under it after a refused add. Or
     {kind: 'note', label}: why there is no button ("Sold out", "Tube only").
     options: {format, formats: [{key, only}], wantOuter, line}. failure is the
     last UnikaColour.addFailure() for this variant, or undefined. */
  function cellView(colour, options, quantities, failure) {
    var variant = variantFor(colour, options.format, options.wantOuter);
    if (!variant) {
      var other = options.formats.filter(function (entry) {
        return entry.key !== options.format && variantFor(colour, entry.key, options.wantOuter);
      })[0];
      return { kind: 'note', label: other ? other.only : 'Sold out', message: '' };
    }
    if (!variant.available) return { kind: 'note', label: 'Sold out', message: '' };

    var quantity = variant.ids.reduce(function (sum, id) {
      return sum + (quantities[id] || 0);
    }, 0);
    var maxed = Boolean(variant.maxed);
    var parts = quantity ? [quantity + ' in cart'] : [];
    parts.push(maxed ? 'no more in stock,' : 'add');
    var name = parts.join(', ') + ' ' + options.line + ' ' + colour.name + ', ' + variant.code;
    var message = maxed ? 'No more in stock' : failure ? failure.message : '';
    return {
      kind: 'add',
      quantity: quantity,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      maxed: maxed,
      message: message,
    };
  }

  /* "22 colours in stock", "19 colours due back", or "19 colours sold out" when
     the page does not say they are coming back. The same words are in the Liquid. */
  function headingText(count, inStock, dueBack) {
    var colours = count === 1 ? '1 colour' : (count || 'No') + ' colours';
    return colours + (inStock ? ' in stock' : dueBack ? ' due back' : ' sold out');
  }

  /* The variant whose price stands beside the heading for all of them: that of
     the first colour that can be added, or null. */
  function leadVariant(colours, format, wantOuter) {
    for (var i = 0; i < colours.length; i++) {
      var variant = variantFor(colours[i], format, wantOuter);
      if (variant && variant.available) return variant;
    }
    return null;
  }

  /* How far the cart is from free shipping. sentence holds [amount], which
     format (cents to money with its currency) fills in; freeSentence is for a
     cart at or past the threshold. '' when there is nothing to say. */
  function shippingLine(cartTotalCents, thresholdCents, sentence, freeSentence, format) {
    if (!(thresholdCents > 0) || !format) return '';
    if (cartTotalCents >= thresholdCents) return String(freeSentence || '').trim();
    return String(sentence || '')
      .trim()
      .replace('[amount]', function () {
        return format(thresholdCents - cartTotalCents);
      });
  }

  /* {variant id: quantity} from the cart's lines, summed per variant. */
  function cartQuantities(items) {
    var out = {};
    (items || []).forEach(function (item) {
      out[item.variant_id] = (out[item.variant_id] || 0) + item.quantity;
    });
    return out;
  }

  /* The format chosen earlier in this visit, if this page offers it. */
  function storedFormat(stored, formats, fallback) {
    var known = formats.some(function (entry) {
      return entry.key === stored;
    });
    return known ? stored : fallback;
  }

  /* Cart requests run one at a time. Each task is chained after the last and
     its own failure is handed to recover, so a throw in one add (in its result
     handler too) neither leaves its button busy nor stalls the adds after it.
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
    matchesFilter: matchesFilter,
    variantFor: variantFor,
    cellView: cellView,
    headingText: headingText,
    leadVariant: leadVariant,
    shippingLine: shippingLine,
    cartQuantities: cartQuantities,
    storedFormat: storedFormat,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  if (typeof customElements === 'undefined' || customElements.get('colour-range')) return;

  var FORMAT_KEY = 'unika-range-format';

  // Storage can be missing or blocked; the choice then lasts for the page only.
  function readFormat() {
    try {
      return window.sessionStorage.getItem(FORMAT_KEY);
    } catch (error) {
      return null;
    }
  }

  function saveFormat(format) {
    try {
      window.sessionStorage.setItem(FORMAT_KEY, format);
    } catch (error) {
      // Not remembered; nothing else depends on it.
    }
  }

  // Write only what changed, so a filter keystroke leaves most of the page alone.
  function setText(element, text) {
    if (element && element.textContent !== text) element.textContent = text;
  }

  function setHidden(element, hidden) {
    if (element && element.hidden !== hidden) element.hidden = hidden;
  }

  customElements.define(
    'colour-range',
    class ColourRange extends HTMLElement {
      connectedCallback() {
        this.formats = JSON.parse(this.dataset.formats || '[]');
        this.wantOuter = this.hasAttribute('data-want-outer');
        this.dueBack = this.hasAttribute('data-due-back');
        this.format = storedFormat(readFormat(), this.formats, this.dataset.format);
        this.family = 'all';
        this.query = '';
        this.failures = {};
        this.quantities = {};
        // Cart requests run one after another, so a count read before an add
        // can never overwrite the count read after it.
        this.queue = Promise.resolve();
        this.money = window.UnikaMoney ? window.UnikaMoney.moneyFormatter(this.dataset.moneySample) : null;

        var family = window.UnikaColour.colourFamily;
        this.colours = Array.prototype.map.call(this.querySelectorAll('[data-u-colour]'), function (cell) {
          return {
            cell: cell,
            name: cell.dataset.name,
            codes: cell.dataset.codes.split(' '),
            // A colour with no known hex (no laminate data) shows under All only.
            family: cell.dataset.hex ? family(cell.dataset.hex) : 'none',
            // Only the colours in stock carry variants.
            variants: cell.dataset.variants ? JSON.parse(cell.dataset.variants) : null,
          };
        });
        this.inStock = this.colours.filter((colour) => colour.variants);
        this.soldOut = this.colours.filter((colour) => !colour.variants);

        this.familyButtons = Array.from(this.querySelectorAll('[data-u-range-family]'));
        this.familyButtons.forEach((button) => {
          var key = button.dataset.uRangeFamily;
          button.hidden = key !== 'all' && !this.colours.some((colour) => colour.family === key);
        });

        this.listen();
        this.measure();
        this.renderFormat();
        this.renderFilter();
        this.refreshCart();
      }

      disconnectedCallback() {
        if (this.sizes) this.sizes.disconnect();
        window.removeEventListener('pageshow', this.onPageShow);
        this.removeEventListener('input', this.onInput);
        this.removeEventListener('click', this.onClick);
        this.removeEventListener('submit', this.onSubmit);
      }

      listen() {
        this.onInput = (event) => {
          if (!event.target.matches('[data-u-range-filter]')) return;
          this.query = event.target.value;
          this.filterChanged();
        };
        this.onClick = (event) => {
          var familyButton = event.target.closest('[data-u-range-family]');
          var formatButton = event.target.closest('[data-u-range-format]');
          if (familyButton) {
            this.family = familyButton.dataset.uRangeFamily;
            this.filterChanged();
          } else if (formatButton) {
            this.format = formatButton.dataset.uRangeFormat;
            saveFormat(this.format);
            this.renderFormat();
          } else if (event.target.closest('[data-u-range-clear]')) {
            var input = this.querySelector('[data-u-range-filter]');
            input.value = '';
            this.query = '';
            this.family = 'all';
            this.filterChanged();
            // The pressed button has just gone; carry on from the field.
            input.focus();
          }
        };
        this.onSubmit = (event) => {
          var form = event.target.closest('[data-u-colour-form]');
          if (!form) return;
          event.preventDefault();
          var colour = this.inStock.find((entry) => entry.cell.contains(form));
          if (colour) this.add(colour, form.querySelector('button'));
        };
        // Back from the cart with the page kept in memory: quantities may have
        // gone down, so a "No more in stock" may no longer hold.
        this.onPageShow = (event) => {
          if (!event.persisted) return;
          this.failures = {};
          this.inStock.forEach((colour) => {
            Object.keys(colour.variants).forEach((key) => delete colour.variants[key].maxed);
          });
          this.refreshCart();
        };
        this.addEventListener('input', this.onInput);
        this.addEventListener('click', this.onClick);
        this.addEventListener('submit', this.onSubmit);
        window.addEventListener('pageshow', this.onPageShow);
      }

      // The heights of the two bars that stick over the page, for the scroll
      // margins that keep a focused control clear of them (assets/unika.css).
      measure() {
        if (!('ResizeObserver' in window)) return;
        var bars = [
          ['--u-range-filters-height', this.querySelector('[data-u-range-controls]')],
          ['--u-range-cartbar-height', this.querySelector('[data-u-range-cartbar]')],
        ];
        this.sizes = new ResizeObserver(() => {
          bars.forEach((bar) => {
            if (bar[1]) this.style.setProperty(bar[0], bar[1].offsetHeight + 'px');
          });
        });
        bars.forEach((bar) => {
          if (bar[1]) this.sizes.observe(bar[1]);
        });
      }

      options() {
        return {
          format: this.format,
          formats: this.formats,
          wantOuter: this.wantOuter,
          line: this.dataset.line,
        };
      }

      renderFormat() {
        this.querySelectorAll('[data-u-range-format]').forEach((button) => {
          button.setAttribute('aria-pressed', String(button.dataset.uRangeFormat === this.format));
        });
        this.renderCounts();
        this.renderColours();
      }

      filterChanged() {
        this.renderFilter();
        this.showResults();
        // Once typing pauses, not on every key.
        window.clearTimeout(this.announceTimer);
        this.announceTimer = window.setTimeout(() => {
          var none = this.querySelector('[data-u-range-none]');
          var texts = none.hidden
            ? Array.from(this.querySelectorAll('[data-u-range-heading]')).filter((heading) => heading.offsetParent)
            : [none.querySelector('p')];
          this.announce(texts.map((element) => element.textContent.trim()).join(', '));
        }, 500);
      }

      renderFilter() {
        this.familyButtons.forEach((button) => {
          button.setAttribute('aria-pressed', String(button.dataset.uRangeFamily === this.family));
        });
        this.colours.forEach((colour) => {
          colour.shown = matchesFilter(colour, this.query, this.family);
          setHidden(colour.cell, !colour.shown);
        });
        this.renderCounts();
        this.renderColours();
      }

      renderCounts() {
        var filtered = this.family !== 'all' || this.query.trim() !== '';
        var shown = this.inStock.filter((colour) => colour.shown !== false);
        var soldOut = this.soldOut.filter((colour) => colour.shown !== false).length;
        var addable = shown.filter((colour) => {
          var variant = variantFor(colour, this.format, this.wantOuter);
          return variant && variant.available;
        }).length;
        var none = !shown.length && !soldOut;

        setText(this.querySelector('[data-u-range-heading="in"]'), headingText(addable, true, this.dueBack));
        setText(this.querySelector('[data-u-range-heading="out"]'), headingText(soldOut, false, this.dueBack));
        setHidden(this.querySelector('[data-u-range-stock]'), none);
        setHidden(this.querySelector('[data-u-range-none]'), !none);
        setHidden(this.querySelector('[data-u-range-soldout]'), !soldOut);
        setHidden(this.querySelector('[data-u-range-more]'), filtered);

        this.lead = leadVariant(shown, this.format, this.wantOuter);
        var line = this.querySelector('[data-u-range-lead]');
        setHidden(line, !this.lead);
        if (this.lead) {
          var format = this.formats.find((entry) => entry.key === this.format);
          setText(line.querySelector('[data-u-range-lead-label]'), format.detail ? format.detail + ', ' : '');
          setText(line.querySelector('[data-u-range-lead-price]'), this.lead.price);
          setText(line.querySelector('[data-u-range-lead-pack]'), this.lead.pack);
        }
      }

      renderColours() {
        this.inStock.forEach((colour) => {
          if (colour.shown !== false) this.renderColour(colour);
        });
      }

      renderColour(colour) {
        var cell = colour.cell;
        var variant = variantFor(colour, this.format, this.wantOuter);
        var view = cellView(colour, this.options(), this.quantities, variant && this.failures[variant.id]);
        var isNote = view.kind === 'note';
        var price = cell.querySelector('[data-u-colour-price]');
        var message = cell.querySelector('[data-u-colour-message]');

        setText(cell.querySelector('[data-u-colour-code]'), variant ? variant.code : colour.codes[0]);
        setText(cell.querySelector('[data-u-colour-note]'), isNote ? ', ' + view.label.toLowerCase() : '');
        // A price of its own only when it is not the one beside the heading.
        var ownPrice =
          variant && this.lead && (variant.price !== this.lead.price || variant.pack !== this.lead.pack)
            ? variant.price + ' ' + variant.pack
            : '';
        setText(price, ownPrice);
        setHidden(price, !ownPrice);
        setText(message, view.message);
        setHidden(message, !view.message);

        var form = cell.querySelector('[data-u-colour-form]');
        var button = form.querySelector('button');
        // A button that goes while it has the focus hands it to the colour's link.
        if (isNote && document.activeElement === button) cell.querySelector('a').focus();
        setHidden(form, isNote);
        if (isNote) return;
        form.querySelector('input[name="id"]').value = variant.id;
        button.classList.toggle('u-range__add--filled', view.quantity > 0);
        setText(button.querySelector('[data-u-colour-quantity]'), view.quantity ? String(view.quantity) : '');
        button.setAttribute('aria-label', view.name);
        if (view.quantity) button.setAttribute('aria-describedby', this.dataset.hint);
        else button.removeAttribute('aria-describedby');
        if (view.maxed || button.dataset.state === 'busy') button.setAttribute('aria-disabled', 'true');
        else button.removeAttribute('aria-disabled');
      }

      // A shorter list can leave the visitor past its end, under the filter
      // bar; bring its start back below the bar.
      showResults() {
        var body = this.querySelector('[data-u-range-results]');
        var bar = this.querySelector('[data-u-range-controls]');
        var gap = body.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
        if (gap < 0) window.scrollBy(0, gap);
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

      get root() {
        return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      }

      // Rejects when the cart cannot be read; the caller decides what to show.
      readCart() {
        return fetch(this.root + 'cart.js', { headers: { Accept: 'application/json' }, cache: 'no-store' })
          .then((response) => {
            if (!response.ok) throw new Error('cart.js returned ' + response.status);
            return response.json();
          })
          .then((cart) => {
            this.quantities = cartQuantities(cart.items);
            this.renderCart(cart);
          });
      }

      refreshCart() {
        this.queue = enqueue(
          this.queue,
          () => this.readCart().then(() => this.renderColours()),
          (error) => console.error('[colour-range] cart could not be read', error),
        );
      }

      renderCart(cart) {
        var bar = this.querySelector('[data-u-range-cartbar]');
        if (!bar || !this.money) return;
        setText(
          bar.querySelector('[data-u-range-cart-count]'),
          cart.item_count === 1 ? '1 item' : cart.item_count + ' items',
        );
        setText(bar.querySelector('[data-u-range-cart-total]'), this.money(cart.total_price));
        // Rendered only for visitors the shipping offer is for.
        var shipping = bar.querySelector('[data-u-range-shipping]');
        if (shipping) {
          var applies = cart.currency === shipping.dataset.currency;
          var threshold = applies ? Number(shipping.dataset.threshold) * 100 : 0;
          setText(
            shipping,
            shippingLine(
              cart.total_price,
              threshold,
              shipping.dataset.sentence,
              shipping.dataset.freeSentence,
              this.money,
            ),
          );
        }
        setHidden(bar, cart.item_count === 0);
      }

      add(colour, button) {
        var variant = variantFor(colour, this.format, this.wantOuter);
        if (!variant || button.dataset.state === 'busy') return;
        var who = colour.name + ' ' + variant.code;
        if (variant.maxed) {
          this.announce(who + ': No more in stock');
          return;
        }

        button.dataset.state = 'busy';
        button.setAttribute('aria-disabled', 'true');
        var finish = () => {
          delete button.dataset.state;
          this.renderCounts();
          this.renderColours();
        };

        this.queue = enqueue(
          this.queue,
          () =>
            fetch(this.root + 'cart/add.js', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ items: [{ id: variant.id, quantity: 1 }] }),
            })
              .then((response) =>
                response
                  .json()
                  .catch(() => null)
                  .then((body) => ({ status: response.status, ok: response.ok, body: body })),
              )
              .catch(() => ({ status: 0, ok: false, body: null }))
              .then((result) =>
                // After a refusal too: the cart may hold more than this page knew.
                this.readCart()
                  .catch((error) => {
                    console.error('[colour-range] cart could not be read', error);
                    if (result.ok) this.quantities[variant.id] = (this.quantities[variant.id] || 0) + 1;
                  })
                  .then(() => this.settle(result, variant, who, finish)),
              ),
          (error) => {
            console.error('[colour-range] add to cart failed', error);
            finish();
            this.announce(who + ': could not be added. Try again.');
          },
        );
      }

      settle(result, variant, who, finish) {
        if (result.ok) {
          delete this.failures[variant.id];
          finish();
          this.announce('Added ' + who + '. ' + (this.quantities[variant.id] || 1) + ' in cart.');
          // The header count listens for this (assets/colour-matcher-cart.js).
          document.dispatchEvent(new CustomEvent('colour-matcher:added', { detail: { variantId: variant.id } }));
          return;
        }
        var failure = window.UnikaColour.addFailure(result.status, result.body);
        console.error('[colour-range] add to cart refused', result.status, failure.message);
        if (failure.kind === 'soldout') variant.available = false;
        if (failure.kind === 'maxed') variant.maxed = true;
        this.failures[variant.id] = failure;
        finish();
        this.announce(who + ': ' + failure.message);
      }
    },
  );
})();
