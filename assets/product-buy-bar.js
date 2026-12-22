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

  if (typeof module !== 'undefined') module.exports = { moneyFormatter };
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

        this.update();
      }

      disconnectedCallback() {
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
        const cents = parseInt(price?.dataset.uUnitPrice, 10);
        const quantity = quantityInput ? parseInt(quantityInput.value, 10) : 1;

        // No total on a sold-out button, and never one that would not match
        // the prices on the page.
        const soldOut = this.querySelector('[type="submit"]')?.disabled;
        if (soldOut || !this.format || !Number.isFinite(cents) || this.format(cents) !== price.dataset.uUnitMoney) {
          total.textContent = '';
          return;
        }
        total.textContent = quantity > 0 ? `, ${this.format(cents * quantity)}` : '';
      }
    }
  );
})();
