/**
 * Trade order pad — type quantities down a list, add the lot in one go.
 *
 * Every product, price and code is rendered by Liquid, so the page reads and
 * searches without JavaScript. What needs JavaScript is the arithmetic, the
 * filter, and posting a whole basket at once; a noscript note says so.
 *
 * Money is formatted with Intl against the market's own currency rather than a
 * hardcoded symbol, so the pad is correct in NZD and AUD without a second code
 * path. Saved lists live in localStorage, which is per-browser and can be
 * unavailable — every read and write is guarded and the feature simply hides.
 */
(function () {
  'use strict';

  /* A refused order may still be partly in the cart: when stock runs short on
     one line, cart/add.js answers 422 yet keeps the other lines and as much of
     the short one as there is. A reply can also be lost after the cart took the
     order. So what went in is read from the cart, never from the reply: how far
     each line rose, up to what was asked. asked is [{id, quantity, name}];
     before and after are {variant id: quantity}. Returns {id, name, added, left}
     per line. */
  function settleOrder(asked, before, after) {
    return asked.map(function (line) {
      const rise = Math.max(0, (after[line.id] || 0) - (before[line.id] || 0));
      const added = Math.min(line.quantity, rise);
      return { id: line.id, name: line.name, added: added, left: line.quantity - added };
    });
  }

  function lineList(lines, key) {
    return lines
      .filter(function (line) {
        return line[key] > 0;
      })
      .map(function (line) {
        return line[key] + ' x ' + line.name;
      })
      .join('; ');
  }

  /* What to tell the buyer, or '' when the cart holds all there is to add.
     lines is what settleOrder() gives; reason is the cart's own sentence. Its
     "Only 1 item was added" counts one line of many, so beside our own list it
     would be wrong and is left out. waiting is every line on the pad now, once
     what went in is taken off: [{id, quantity, name}]. What it has beyond the
     lines that were not added was typed after the order was sent. unanswered
     is true when no reply came: the order may still land, so with nothing added
     it is not said to have failed. Not added comes first: a long order may need
     scrolling to read. */
  function orderMessage(lines, reason, waiting, unanswered) {
    const added = lineList(lines, 'added');
    const left = lineList(lines, 'left');
    const unsent = lineList(
      waiting.map(function (line) {
        const sent = lines.find(function (one) {
          return one.id === line.id;
        });
        return { name: line.name, more: line.quantity - (sent ? sent.left : 0) };
      }),
      'more'
    );
    if (!left && !unsent) return '';
    const said = left && !(added && /\badded\b/i.test(reason)) ? reason : '';
    const nothing = unanswered ? 'Nothing from this order is in your cart yet.' : 'Nothing was added to your cart.';
    return [
      added ? '' : [nothing, said].filter(Boolean).join(' '),
      added && left ? 'Not added: ' + left + '.' : '',
      added ? said : '',
      unsent ? 'Not sent yet: ' + unsent + '.' : '',
      added ? 'Added to your cart: ' + added + '.' : '',
      waiting.length > 0 && (added || unsent) ? 'What is not in your cart is still filled in on the list.' : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /* Whether a row answers the search: every word typed is somewhere in its text
     (lower case: the title as shown and as stored, the variant and its code), in
     any order. A number of one or two digits must start a word, or "12" would
     find every code with a 12 in it. */
  function matchesSearch(text, query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.every(function (word) {
      if (!/^\d{1,2}$/.test(word)) return text.indexOf(word) !== -1;
      return text.split(/[^a-z0-9]+/).some(function (part) {
        return part.indexOf(word) === 0;
      });
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { settleOrder: settleOrder, orderMessage: orderMessage, matchesSearch: matchesSearch };
    return;
  }

  const root = document.querySelector('[data-order-pad]');
  if (!root) return;

  const form = root.querySelector('[data-order-pad-form]');
  const rows = Array.from(root.querySelectorAll('[data-order-pad-row]'));
  const groups = Array.from(root.querySelectorAll('[data-order-pad-group]'));
  const quantities = Array.from(root.querySelectorAll('[data-order-pad-qty]'));
  const findInput = root.querySelector('[data-order-pad-find]');
  const countEl = root.querySelector('[data-order-pad-count]');
  const emptyEl = root.querySelector('[data-order-pad-empty]');
  const linesEl = root.querySelector('[data-order-pad-lines]');
  const totalEl = root.querySelector('[data-order-pad-total]');
  const submitButton = root.querySelector('[data-order-pad-submit]');
  const clearButton = root.querySelector('[data-order-pad-clear]');
  const errorEl = root.querySelector('[data-order-pad-error]');
  const saveEl = root.querySelector('[data-order-pad-save]');
  const saveButton = root.querySelector('[data-order-pad-save-button]');
  const listNameInput = root.querySelector('[data-order-pad-list-name]');
  const listsEl = root.querySelector('[data-order-pad-lists]');
  const chipsEl = root.querySelector('[data-order-pad-list-chips]');

  // One request that hangs must not hold the pad for ever.
  const REQUEST_TIMEOUT = 12000;
  // After an order with no answer: time for the store to finish it unseen.
  const LATE_ADD_CHECK = 4000;
  let sending = false;
  // The last order, {asked, before}, while it is not known what became of it.
  // Nothing more is sent until the cart has been read and it is settled.
  let unsettled = null;

  const STORAGE_KEY = 'unika:order-pad:lists';
  // With .js the cart gives its reason for a refusal in description; without, it does not.
  const cartAddUrl = root.dataset.cartAddUrl + '.js';
  const cartUrl = root.dataset.cartUrl;

  // Liquid renders the Price column with `money_with_currency` ("$16.25 NZD").
  // Intl's default gives "NZ$16.25", so the same row disagreed with itself.
  // Take the narrow symbol and append the code to match Liquid exactly, in
  // whichever currency the market is running.
  const currencyCode = root.dataset.currency || 'NZD';
  const amountFormat = new Intl.NumberFormat(root.dataset.locale || undefined, {
    style: 'currency',
    currency: currencyCode,
    currencyDisplay: 'narrowSymbol',
  });
  const money = {
    format: function (amount) {
      return amountFormat.format(amount) + ' ' + currencyCode;
    },
  };

  const canStore = (function () {
    try {
      window.localStorage.setItem(STORAGE_KEY + ':probe', '1');
      window.localStorage.removeItem(STORAGE_KEY + ':probe');
      return true;
    } catch (error) {
      return false;
    }
  })();

  /* Tally ------------------------------------------------------------------ */

  function lineItems() {
    return quantities
      .map(function (input) {
        return {
          id: Number(input.dataset.variantId),
          quantity: Number(input.value) || 0,
          name: input.dataset.name,
        };
      })
      .filter(function (line) {
        return line.quantity > 0;
      });
  }

  function refreshTally() {
    let cents = 0;

    quantities.forEach(function (input) {
      const quantity = Number(input.value) || 0;
      const lineCents = quantity * Number(input.dataset.price || 0);
      cents += lineCents;

      const cell = input.closest('tr').querySelector('[data-order-pad-line]');
      if (cell) cell.textContent = quantity > 0 ? money.format(lineCents / 100) : '';
      input.classList.toggle('is-set', quantity > 0);
    });

    const lines = lineItems().length;

    if (linesEl) {
      linesEl.textContent = lines === 0 ? 'No lines yet' : lines === 1 ? '1 line' : lines + ' lines';
    }
    if (totalEl) totalEl.textContent = lines === 0 ? '' : money.format(cents / 100);
    if (submitButton) submitButton.disabled = sending || lines === 0;
    if (clearButton) clearButton.hidden = lines === 0;
    if (saveEl) saveEl.hidden = lines === 0 || !canStore;
  }

  /* Filter ----------------------------------------------------------------- */

  function applyFilter(term) {
    const needle = term.trim();
    let shown = 0;

    rows.forEach(function (row) {
      const match = matchesSearch(row.dataset.search || '', needle);
      row.hidden = !match;
      if (match) shown += 1;
    });

    // A group heading with nothing under it is noise.
    groups.forEach(function (group) {
      const visible = group.querySelector('[data-order-pad-row]:not([hidden])');
      group.hidden = !visible;
    });

    if (emptyEl) emptyEl.hidden = shown !== 0;
    if (countEl) {
      countEl.textContent = needle === '' ? '' : shown === 1 ? '1 item' : shown + ' items';
    }
  }

  /* Saved lists ------------------------------------------------------------ */

  function readLists() {
    try {
      return JSON.parse(window.localStorage.getItem(STORAGE_KEY)) || {};
    } catch (error) {
      return {};
    }
  }

  function writeLists(lists) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lists));
      return true;
    } catch (error) {
      return false;
    }
  }

  function renderLists() {
    if (!listsEl || !chipsEl) return;

    const lists = readLists();
    const names = Object.keys(lists).sort();

    chipsEl.textContent = '';
    listsEl.hidden = names.length === 0;

    names.forEach(function (name) {
      const item = document.createElement('li');
      item.className = 'order-pad__chip-item';

      const load = document.createElement('button');
      load.type = 'button';
      load.className = 'order-pad__chip-load';
      load.textContent = name;
      load.addEventListener('click', function () {
        loadList(lists[name]);
      });

      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'order-pad__chip-drop';
      drop.setAttribute('aria-label', 'Delete the list ' + name);
      drop.textContent = '×';
      drop.addEventListener('click', function () {
        const next = readLists();
        delete next[name];
        writeLists(next);
        renderLists();
      });

      item.append(load, drop);
      chipsEl.append(item);
    });
  }

  function loadList(saved) {
    quantities.forEach(function (input) {
      input.value = saved[input.dataset.variantId] || 0;
    });
    refreshTally();
    if (findInput) {
      findInput.value = '';
      applyFilter('');
    }
  }

  /* Submit ----------------------------------------------------------------- */

  function showError(message) {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  /* {variant id: quantity} in the cart, or null when it cannot be read. */
  function readCart() {
    const shared = window.UnikaColour;
    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    return shared.readCart(window.fetch.bind(window), root, REQUEST_TIMEOUT).then(function (result) {
      return result.ok && result.body ? shared.cartQuantities(result.body.items) : null;
    });
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  function setSending(on) {
    sending = on;
    if (on) submitButton.setAttribute('aria-busy', 'true');
    else submitButton.removeAttribute('aria-busy');
    refreshTally();
  }

  /* Takes what went in off the quantities, which may have been typed in since. */
  function takeOff(lines) {
    lines.forEach(function (line) {
      const input = quantities.find(function (one) {
        return Number(one.dataset.variantId) === line.id;
      });
      if (input && line.added > 0) input.value = Math.max(0, (Number(input.value) || 0) - line.added);
    });
    refreshTally();
  }

  /* An order whose lines are known: the pad keeps only what is still to be
     added. On to the cart when that is nothing; otherwise the buyer stays and is
     told what is in the cart and what is not. */
  function settle(lines, reason, unanswered) {
    takeOff(lines);
    // Before leaving too: Back from the cart may show this page as it was left.
    window.refreshCartCount(); // assets/global.js
    const message = orderMessage(lines, reason, lineItems(), unanswered);
    if (!message) {
      window.location.href = cartUrl;
      return;
    }
    showError(message);
  }

  function anyAdded(order, after) {
    return settleOrder(order.asked, order.before, after).some(function (line) {
      return line.added > 0;
    });
  }

  const UNKNOWN = 'The cart did not answer, so we cannot say what was added. Press the button again to check your cart first.';

  const NO_REASON = 'There may be no more in stock.';

  /* Resolves once the pad may be used again. */
  async function send() {
    const now = await readCart();
    if (!now) {
      showError(unsettled ? UNKNOWN : 'The cart did not answer. Nothing was sent. Please try again.');
      return;
    }

    if (unsettled) {
      const order = unsettled;
      unsettled = null;
      if (anyAdded(order, now)) {
        // The earlier order went in after all: nothing is sent on this press.
        settle(settleOrder(order.asked, order.before, now), '');
        return;
      }
    }

    const order = { asked: lineItems(), before: now };
    if (order.asked.length === 0) return;
    unsettled = order;

    const result = await window.UnikaColour.request(
      window.fetch.bind(window),
      cartAddUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          items: order.asked.map(function (line) {
            return { id: line.id, quantity: line.quantity };
          }),
        }),
      },
      REQUEST_TIMEOUT
    );

    // Only the cart's own JSON says so: any other page may come with a 200.
    if (result.ok && result.body) {
      unsettled = null;
      settle(settleOrder(order.asked, {}, askedQuantities(order.asked)), '');
      return;
    }

    const reason = (result.body && (result.body.description || result.body.message)) || NO_REASON;
    const refused = result.status === 422;
    if (!refused) await wait(LATE_ADD_CHECK);
    const after = await readCart();
    if (!after) {
      showError(UNKNOWN);
      return;
    }
    // A 422 is final. Without an answer the order may still land, so unless some
    // of it is in the cart it stays unsettled and the next press looks first.
    if (refused || anyAdded(order, after)) unsettled = null;
    settle(
      settleOrder(order.asked, order.before, after),
      refused ? String(reason) : window.UnikaColour.addFailure(result.status, null).message,
      !refused
    );
  }

  function askedQuantities(asked) {
    const out = {};
    asked.forEach(function (line) {
      out[line.id] = line.quantity;
    });
    return out;
  }

  function submit(event) {
    event.preventDefault();
    if (sending) return;

    const invalid = quantities.find(function (input) {
      return !input.checkValidity();
    });
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    if (lineItems().length === 0) return;

    if (errorEl) errorEl.hidden = true;
    setSending(true);
    send()
      .catch(function (error) {
        console.error('[order-pad] add to cart failed', error);
        showError(unsettled ? UNKNOWN : 'That did not add to the cart. Please try again.');
      })
      .then(function () {
        setSending(false);
      });
  }

  /* Wiring ----------------------------------------------------------------- */

  quantities.forEach(function (input) {
    input.addEventListener('input', refreshTally);
    input.addEventListener('focus', function () {
      input.select();
    });
  });

  if (findInput) {
    findInput.addEventListener('input', function () {
      applyFilter(findInput.value);
    });
  }

  if (clearButton) {
    clearButton.addEventListener('click', function () {
      quantities.forEach(function (input) {
        input.value = 0;
      });
      refreshTally();
    });
  }

  if (saveButton && listNameInput) {
    saveButton.addEventListener('click', function () {
      const name = listNameInput.value.trim();
      if (name === '') {
        listNameInput.focus();
        return;
      }

      const saved = {};
      lineItems().forEach(function (line) {
        saved[line.id] = line.quantity;
      });

      const lists = readLists();
      lists[name] = saved;

      if (writeLists(lists)) {
        listNameInput.value = '';
        renderLists();
      } else {
        showError('This browser would not save the list.');
      }
    });
  }

  if (form) form.addEventListener('submit', submit);

  renderLists();
  refreshTally();
})();
