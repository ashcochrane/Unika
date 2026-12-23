/* Product page buy bar: quantity stepper and Add button (sections/main-product,
   snippets/buy-buttons). It keeps the running total on the Add button, and on a
   phone, where the bar is fixed to the bottom of the screen, it tells the page
   how tall the bar is so the footer is not covered. */
(function () {
  // Liquid renders `123456789 | money_with_currency` into data-money-sample.
  // Reading the symbol, separators and currency code from that sample formats
  // the total exactly as money_with_currency does for the current market.
  function moneyFormatter(sample) {
    if (typeof sample !== 'string') return null;
    const start = sample.indexOf('1');
    if (start < 0) return null;

    let digits = '';
    const separators = {};
    let end = start;
    for (let i = start; i < sample.length; i++) {
      const char = sample[i];
      if (/\d/.test(char)) {
        digits += char;
        end = i + 1;
      } else if (/\d/.test(sample[i + 1] || '') && digits.length > 0 && !(digits.length in separators)) {
        separators[digits.length] = char;
      } else {
        break;
      }
    }

    let decimals;
    let decimalSeparator = '';
    if (digits === '123456789' && separators[7]) {
      decimals = 2;
      decimalSeparator = separators[7];
    } else if (digits === '1234568' && !separators[7]) {
      decimals = 0;
    } else {
      return null;
    }
    const thousands = separators[1] || '';
    const prefix = sample.slice(0, start);
    const suffix = sample.slice(end);

    return function format(cents) {
      const rounded = Math.round(cents);
      const whole = decimals === 2 ? Math.floor(rounded / 100) : Math.round(rounded / 100);
      let number = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, thousands);
      if (decimals === 2) number += decimalSeparator + String(rounded % 100).padStart(2, '0');
      return prefix + number + suffix;
    };
  }

  // The text after "Add to cart": ", $26.76 NZD", or nothing. No total on a
  // sold-out button; none when volume price breaks apply, since unit price ×
  // quantity would overstate the charge; and never one that would not match
  // the unit price shown on the page.
  function totalText({ format, cents, unitMoney, quantity, soldOut, priceBreaks }) {
    if (soldOut || priceBreaks || !format || !Number.isFinite(cents) || !(quantity > 0)) return '';
    if (format(cents) !== unitMoney) return '';
    return `, ${format(cents * quantity)}`;
  }

  if (typeof module !== 'undefined') module.exports = { moneyFormatter, totalText };
  // The colour range page's cart bar writes money the same way (assets/colour-range.js).
  if (typeof window !== 'undefined') window.UnikaMoney = { moneyFormatter };
  if (typeof customElements === 'undefined' || customElements.get('product-buy-bar')) return;

  customElements.define(
    'product-buy-bar',
    class ProductBuyBar extends HTMLElement {
      connectedCallback() {
        this.format = moneyFormatter(this.dataset.moneySample);
        this.update = this.update.bind(this);
        this.addEventListener('change', this.update);
        this.addEventListener('input', this.update);

        this.unsubscribers = [];
        if (typeof subscribe === 'function' && typeof PUB_SUB_EVENTS !== 'undefined') {
          this.unsubscribers.push(subscribe(PUB_SUB_EVENTS.variantChange, this.update));
          this.unsubscribers.push(subscribe(PUB_SUB_EVENTS.quantityUpdate, this.update));
        }

        if (!this.closest('[data-original-section]') && 'ResizeObserver' in window) {
          this.resizeObserver = new ResizeObserver(() => {
            document.documentElement.style.setProperty('--u-buy-bar-height', `${this.offsetHeight}px`);
          });
          this.resizeObserver.observe(this);
        }

        // The phone bar shows "Add, $x" whenever the button's label is "Add to cart",
        // including while it is briefly disabled during a variant or cart request,
        // so the label does not jump. Sold out and Unavailable show in full.
        const submit = this.querySelector('[type="submit"]');
        const label = submit?.querySelector('span');
        if (label && typeof MutationObserver !== 'undefined') {
          const addText = (window.variantStrings?.addToCart || '').trim();
          const sync = () => submit.classList.toggle('u-buy-bar__submit--add', label.textContent.trim() === addText);
          this.labelObserver = new MutationObserver(sync);
          this.labelObserver.observe(label, { childList: true, characterData: true, subtree: true });
          sync();
        }

        this.update();
      }

      disconnectedCallback() {
        this.labelObserver?.disconnect();
        this.unsubscribers.forEach((unsubscribe) => unsubscribe());
        this.resizeObserver?.disconnect();
        this.removeEventListener('change', this.update);
        this.removeEventListener('input', this.update);
      }

      // The price block is re-rendered by product-info.js on every variant
      // change, so it is looked up each time.
      update() {
        const total = this.querySelector('[data-u-buy-total]');
        if (!total) return;
        const price = this.closest('product-info')?.querySelector('[data-u-unit-price]');
        const quantityInput = this.querySelector('input[name="quantity"]');
        total.textContent = totalText({
          format: this.format,
          cents: parseInt(price?.dataset.uUnitPrice, 10),
          unitMoney: price?.dataset.uUnitMoney,
          quantity: quantityInput ? parseInt(quantityInput.value, 10) : 1,
          soldOut: Boolean(this.querySelector('[type="submit"]')?.disabled),
          priceBreaks: this.hasAttribute('data-price-breaks'),
        });
      }
    }
  );
})();
