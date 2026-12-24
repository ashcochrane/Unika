/* Colour range page (sections/colour-range.liquid): filter the colours by name,
   code and family, switch format, and add a colour to the cart in one press.

   Each colour in stock carries, per format, the one variant its plus button
   adds (Liquid decides: the Single, or the Outer for an AU trade buyer, or with
   that gone what is left of the colour) as JSON in data-variants. Quantities and the cart bar come from /cart.js, read on
   load, after every add and when the visitor comes back to the page. The pure helpers at the top run under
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

  /* What the plus adds for a colour in this format: {id, packs, code, price, pack,
     outer, available}, or null when it has nothing for this buyer. When that is
     not the format's usual pack it also has note ("outer of 9 only") and adds,
     the pack for the button's name. wantOuter is true for a buyer of outers
     only, who must never be given a Single. standIn, where there is one, is the
     entry to show once this one is refused as sold out. */
  function variantFor(colour, format, wantOuter) {
    var variant = colour.variants[format];
    if (!variant || (wantOuter && !variant.outer)) return null;
    return variant;
  }

  /* Whether any of a colour can be added, in this format or another: what "in
     stock" means on every page (snippets/buyer-colour-state.liquid). */
  function canAdd(colour) {
    return Object.keys(colour.variants).some(function (key) {
      return colour.variants[key].available;
    });
  }

  /* A colour's entries for one variant: more than one when it stands in for the
     usual pack of another format. */
  function entriesFor(colour, id) {
    return Object.keys(colour.variants)
      .map(function (key) {
        return colour.variants[key];
      })
      .filter(function (variant) {
        return variant.id === id;
      });
  }

  /* Said under a colour, and aloud, when its plus has just changed to another
     pack. The pack and price are the words Liquid sent for the stand-in. */
  function standInMessage(standIn) {
    var article = /^[aeiou]/i.test(standIn.adds) ? 'an ' : 'a ';
    return 'That pack has sold out. The plus now adds ' + article + standIn.adds + ', ' + standIn.price + '.';
  }

  /* Whether a press at now falls in the moment after a plus changed what it
     adds. heldUntil is unset or 0 when nothing is held. */
  function insideHold(heldUntil, now) {
    return now < (heldUntil || 0);
  }

  /* A variant the cart refused as sold out: each entry that adds it gives way to
     its standIn, the entry a fresh page would have there (Liquid sends it), or
     with none is no longer available. A refused variant stands in nowhere. The
     entry swapped in has notice, which a fresh page's does not. */
  function sellOut(colour, id) {
    Object.keys(colour.variants).forEach(function (key) {
      var variant = colour.variants[key];
      if (variant.standIn && variant.standIn.id === id) delete variant.standIn;
      if (variant.id !== id) return;
      if (variant.standIn) {
        colour.variants[key] = variant.standIn;
        variant.standIn.notice = standInMessage(variant.standIn);
      } else {
        variant.available = false;
      }
    });
  }

  /* The cart's other packs of a colour in the same format, by the store's own
     pack names: "1 outer of 9", "2 outers of 9 and 1 pack of 12". '' for none.
     variant.packs: [{id, title}] for every pack of the format. */
  function otherPacks(variant, quantities) {
    return variant.packs
      .filter(function (pack) {
        return pack.id !== variant.id && quantities[pack.id] > 0;
      })
      .map(function (pack) {
        var count = quantities[pack.id];
        return count + ' ' + (count === 1 ? pack.title : pack.title.replace(/^\w+/, '$&s'));
      })
      .join(' and ');
  }

  /* The line beside the button's number: "plus 1 outer of 9 in cart", without
     the "plus" when the button has no number to add to. */
  function othersText(variant, quantities) {
    var others = otherPacks(variant, quantities);
    if (!others) return '';
    return (quantities[variant.id] > 0 ? 'plus ' : '') + others + ' in cart';
  }

  /* What the cart holds of a colour in this format, in the words of its button
     and line: "1 in cart, plus 1 outer of 9 in cart". '' for none. */
  function inCartText(variant, quantities) {
    var quantity = quantities[variant.id] || 0;
    return [quantity ? quantity + ' in cart' : '', othersText(variant, quantities)].filter(Boolean).join(', ');
  }

  /* Everything a colour in stock shows in this format. {kind: 'add', quantity,
     others, name, maxed, message}: the button, showing how many of the variant
     it adds are in the cart; the line for other packs; the button's accessible
     name, starting with what it shows (WCAG 2.5.3); a note when it adds another
     pack than usual; and a reason under it after a refused add. Or {kind: 'note', label, others}: why there is no button
     ("Sold out", "Tube only"). options: {format, formats: [{key, only}],
     wantOuter, line}. failure is the last UnikaColour.addFailure() for this
     variant, or undefined. */
  function cellView(colour, options, quantities, failure) {
    var variant = variantFor(colour, options.format, options.wantOuter);
    var others = variant ? othersText(variant, quantities) : '';
    if (!variant || !variant.available) {
      var other = options.formats.filter(function (entry) {
        var instead = entry.key !== options.format && variantFor(colour, entry.key, options.wantOuter);
        return instead && instead.available;
      })[0];
      return { kind: 'note', label: other ? other.only : 'Sold out', others: others, message: '' };
    }

    var maxed = Boolean(variant.maxed);
    var held = inCartText(variant, quantities);
    var parts = held ? [held] : [];
    parts.push(maxed ? 'no more in stock,' : 'add');
    var name = parts.join(', ') + ' ' + options.line + ' ' + withCode(colour.name, variant.code, ', ');
    if (variant.adds) name += ', ' + variant.adds;
    var message = maxed ? 'No more in stock' : failure ? failure.message : variant.notice || '';
    return {
      kind: 'add',
      quantity: quantities[variant.id] || 0,
      others: others,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      note: variant.note || '',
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
     the first colour that can be added in its usual pack, or null. */
  function leadVariant(colours, format, wantOuter) {
    for (var i = 0; i < colours.length; i++) {
      var variant = variantFor(colours[i], format, wantOuter);
      if (variant && variant.available && !variant.note) return variant;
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

  /* A setting in the shop's currency ("250", "19.99") in cents. */
  function toCents(amount) {
    return Math.round(Number(amount) * 100);
  }

  /* The format chosen earlier in this visit, if this page offers it. */
  function storedFormat(stored, formats, fallback) {
    var known = formats.some(function (entry) {
      return entry.key === stored;
    });
    return known ? stored : fallback;
  }

  /* before is null when the cart had not been read: nothing to compare with. */
  function rose(before, after) {
    return before !== null && after > before;
  }

  /* Whether the cart said it took an add. Its answer is JSON; a 200 that is not
     (a network's login page, a bot check) comes from something else. */
  function addAnswered(result) {
    return Boolean(result.ok && result.body);
  }

  /* Whether an add went through. A reply can be lost (no answer, a server error)
     after the cart took the item; the count going up shows that it did. A 422
     is the cart's own refusal and stands. */
  function wasAdded(result, before, after) {
    return addAnswered(result) || (result.status !== 422 && rose(before, after));
  }

  /* Whether an add given up as unanswered has landed since. failure.before is
     the quantity when the button was pressed. */
  function addedLate(failure, quantity) {
    return Boolean(failure) && failure.kind === 'retry' && rose(failure.before, quantity);
  }

  /* "Light Stone, CF436", or the name alone for a colour with no code. */
  function withCode(name, code, joint) {
    return code ? name + joint + code : name;
  }

  /* "No more in stock" holds until the cart has fewer than when it was said. */
  function stillMaxed(variant, quantities) {
    return Boolean(variant.maxed) && (quantities[variant.id] || 0) >= variant.maxedAt;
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
    canAdd: canAdd,
    entriesFor: entriesFor,
    sellOut: sellOut,
    insideHold: insideHold,
    shippingLine: shippingLine,
    storedFormat: storedFormat,
    inCartText: inCartText,
    addAnswered: addAnswered,
    wasAdded: wasAdded,
    addedLate: addedLate,
    stillMaxed: stillMaxed,
    toCents: toCents,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  if (typeof customElements === 'undefined' || customElements.get('colour-range')) return;

  var FORMAT_KEY = 'unika-range-format';
  // One request that hangs must not hold up the presses queued behind it.
  var REQUEST_TIMEOUT = 12000;
  // Switching between tabs reads the cart no more often than this.
  var REREAD_AFTER = 5000;
  // After an add with no answer: time for the store to finish it unseen.
  var LATE_ADD_CHECK = 4000;
  // After a plus changes to another pack: a press meant for the old one is
  // dropped, and there is time to see the new price.
  var STAND_IN_HOLD = 1500;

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
        // Ends each hold on a button early (holdStandIn).
        this.holds = new Set();
        this.quantities = {};
        this.lastRead = 0;
        // Whether quantities has ever come from the cart itself.
        this.cartKnown = false;
        var cartbar = this.querySelector('[data-u-range-cartbar]');
        // What the header showed when the page was made.
        this.itemCount = cartbar ? Number(cartbar.dataset.itemCount) : 0;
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
        window.clearTimeout(this.lateTimer);
        this.holds.forEach((release) => release());
        window.removeEventListener('pageshow', this.onPageShow);
        document.removeEventListener('visibilitychange', this.onVisible);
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
        // Back from the cart with the page kept in memory.
        this.onPageShow = (event) => {
          if (!event.persisted) return;
          this.failures = {};
          this.refreshCart();
        };
        // Back from another tab, where the cart may have changed.
        this.onVisible = () => {
          if (document.visibilityState !== 'visible' || Date.now() - this.lastRead < REREAD_AFTER) return;
          this.refreshCart();
        };
        this.addEventListener('input', this.onInput);
        this.addEventListener('click', this.onClick);
        this.addEventListener('submit', this.onSubmit);
        window.addEventListener('pageshow', this.onPageShow);
        document.addEventListener('visibilitychange', this.onVisible);
      }

      // What sticks under the header: the whole filter bar, or on a phone, where
      // that has no box of its own, the field and the pills (assets/unika.css).
      stickyBar() {
        var bar = this.querySelector('[data-u-range-controls]');
        return bar.offsetHeight ? bar : this.querySelector('[data-u-range-filters]');
      }

      // The heights of the two bars that stick over the page, for the scroll
      // margins that keep a focused control clear of them (assets/unika.css).
      measure() {
        var cartbar = this.querySelector('[data-u-range-cartbar]');
        if (!('ResizeObserver' in window) || !cartbar) return;
        this.sizes = new ResizeObserver(() => {
          this.style.setProperty('--u-range-filters-height', this.stickyBar().offsetHeight + 'px');
          this.style.setProperty('--u-range-cartbar-height', cartbar.offsetHeight + 'px');
        });
        this.querySelectorAll('[data-u-range-controls], [data-u-range-filters], [data-u-range-cartbar]').forEach((bar) =>
          this.sizes.observe(bar),
        );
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
        var addable = shown.filter(canAdd).length;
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
        var others = cell.querySelector('[data-u-colour-others]');
        var message = cell.querySelector('[data-u-colour-message]');

        var code = variant ? variant.code : colour.codes[0];
        setText(cell.querySelector('[data-u-colour-code]'), code);
        var note = isNote ? view.label.toLowerCase() : view.note;
        setText(cell.querySelector('[data-u-colour-note]'), note ? (code ? ', ' : '') + note : '');
        // A price of its own only when it is not the one beside the heading.
        var ownPrice =
          variant && (this.lead ? variant.price !== this.lead.price || variant.pack !== this.lead.pack : !isNote)
            ? variant.price + ' ' + variant.pack
            : '';
        setText(price, ownPrice);
        setHidden(price, !ownPrice);
        setText(others, view.others);
        setHidden(others, !view.others);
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
        if (view.quantity || view.others) button.setAttribute('aria-describedby', this.dataset.hint);
        else button.removeAttribute('aria-describedby');
        if (view.maxed || button.dataset.state === 'busy') button.setAttribute('aria-disabled', 'true');
        else button.removeAttribute('aria-disabled');
      }

      // A shorter list can leave the visitor past its end, under the filter
      // bar; bring its start back below the bar.
      showResults() {
        var body = this.querySelector('[data-u-range-results]');
        var bar = this.stickyBar();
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
        this.lastRead = Date.now();
        return window.UnikaColour.readCart(window.fetch.bind(window), this.root, REQUEST_TIMEOUT).then((result) => {
          if (!result.ok || !result.body) throw new Error('cart.js returned ' + result.status);
          var cart = result.body;
          this.quantities = window.UnikaColour.cartQuantities(cart.items);
          this.cartKnown = true;
          var late = false;
          this.inStock.forEach((colour) => {
            Object.keys(colour.variants).forEach((key) => {
              var variant = colour.variants[key];
              if (addedLate(this.failures[variant.id], this.quantities[variant.id] || 0)) {
                late = true;
                this.added(colour.name, variant);
              }
              if (!variant.maxed || stillMaxed(variant, this.quantities)) return;
              variant.maxed = false;
              delete this.failures[variant.id];
            });
          });
          this.renderCart(cart);
          if (late || cart.item_count !== this.itemCount) this.refreshHeader();
          this.itemCount = cart.item_count;
        });
      }

      // The header count listens for this (assets/colour-matcher-cart.js).
      refreshHeader() {
        document.dispatchEvent(new CustomEvent('colour-matcher:added', { detail: {} }));
      }

      refreshCart() {
        // Claimed now, not when its turn comes, so two events make one read.
        this.lastRead = Date.now();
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
          var threshold = applies ? toCents(shipping.dataset.threshold) : 0;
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
        if (!variant || button.dataset.state === 'busy' || insideHold(colour.heldUntil, Date.now())) return;
        var who = withCode(colour.name, variant.code, ' ');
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

        var pressedAt = window.scrollY;
        this.queue = enqueue(
          this.queue,
          () => {
            var before = this.cartKnown ? this.quantities[variant.id] || 0 : null;
            var options = {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ items: [{ id: variant.id, quantity: 1 }] }),
            };
            return window.UnikaColour.request(window.fetch.bind(window), this.root + 'cart/add.js', options, REQUEST_TIMEOUT).then(
              (result) =>
                // After a refusal too: the cart may hold more than this page knew.
                this.readCart()
                  .catch((error) => {
                    console.error('[colour-range] cart could not be read', error);
                    if (!addAnswered(result)) return;
                    this.quantities[variant.id] = (before || 0) + 1;
                    this.refreshHeader();
                  })
                  .then(() => {
                    if (wasAdded(result, before, this.quantities[variant.id] || 0)) {
                      this.added(colour.name, variant);
                      finish();
                    } else {
                      this.refused(result, before, colour, variant, who, finish);
                      // Under the last card on a phone the reason can lie behind the cart bar.
                      // 'nearest' leaves the page alone when it is in view, and so do we
                      // when the buyer has scrolled on since the press.
                      var message = button.closest('[data-u-colour]').querySelector('[data-u-colour-message]');
                      if (message && !message.hidden && window.scrollY === pressedAt) {
                        message.scrollIntoView({ block: 'nearest' });
                      }
                    }
                  }),
            );
          },
          (error) => {
            console.error('[colour-range] add to cart failed', error);
            finish();
            this.announce(who + ': ' + window.UnikaColour.addFailure(0, null).message);
          },
        );
      }

      // The caller renders.
      added(name, variant) {
        delete this.failures[variant.id];
        this.inStock.forEach((colour) => entriesFor(colour, variant.id).forEach((entry) => delete entry.notice));
        this.announce('Added ' + withCode(name, variant.code, ' ') + '. ' + inCartText(variant, this.quantities) + '.');
      }

      refused(result, before, colour, variant, who, finish) {
        var failure = window.UnikaColour.addFailure(result.status, result.body);
        console.error('[colour-range] add to cart refused', result.status, failure.message);
        // What the pressed plus is about to change to, where there is something.
        var standIn = failure.kind === 'soldout' ? variant.standIn : null;
        if (failure.kind === 'soldout') sellOut(colour, variant.id);
        entriesFor(colour, variant.id).forEach((entry) => {
          if (failure.kind !== 'maxed') return;
          entry.maxed = true;
          entry.maxedAt = this.quantities[variant.id] || 0;
        });
        if (failure.kind === 'retry') {
          // With no count from before the press, the read just made will do.
          failure.before = before === null && this.cartKnown ? this.quantities[variant.id] || 0 : before;
          window.clearTimeout(this.lateTimer);
          // The answer may be given up on after the grid has left the page.
          if (this.isConnected) this.lateTimer = window.setTimeout(() => this.refreshCart(), LATE_ADD_CHECK);
        }
        this.failures[variant.id] = failure;
        finish();
        // The answer may come after the grid has left the page.
        if (standIn && this.isConnected) this.holdStandIn(colour);
        this.announce(who + ': ' + (standIn ? standIn.notice : failure.message));
      }

      // Keeps one colour's button as it is during an add, in the same tick as the
      // render that changed what it adds. Other buttons and the queue go on.
      holdStandIn(colour) {
        var button = colour.cell.querySelector('[data-u-colour-form] button');
        colour.heldUntil = Date.now() + STAND_IN_HOLD;
        button.dataset.state = 'busy';
        button.setAttribute('aria-disabled', 'true');
        var release = () => {
          window.clearTimeout(timer);
          this.holds.delete(release);
          colour.heldUntil = 0;
          delete button.dataset.state;
          button.removeAttribute('aria-disabled');
          this.renderColour(colour);
        };
        var timer = window.setTimeout(release, STAND_IN_HOLD);
        this.holds.add(release);
      }
    },
  );
})();
