/**
 * The home hero's swatch fan: the ColorFill colours in stock, hung on one ring
 * and fanned out like a laminate sample deck (snippets/swatch-fan.liquid).
 *
 * The colours are a ring list and one number, `position`, says which is in
 * front. Card i sits at offset d = wrapOffset(i, position, n) and everything
 * about it is cardState(d), so a card crossing from one side to the other
 * passes through the front. Bringing a colour forward is one spring on
 * `position`.
 *
 * The functions above the element are pure and run under node --test
 * (tests/js/swatch-fan.test.mjs).
 */
(function () {
  'use strict';

  const STEP_DEG = 11; // turn about the ring per position
  const TUCK_DEG = 5; // extra turn of a card hidden past the last visible one
  const VISIBLE = 5; // cards shown each side unless the stylesheet says fewer
  const SHADE_PER_STEP = 0.036; // black over a card, per position back
  const SHADE_STEPS = 5;
  const LABEL_REACH = 0.5; // a label is gone this far from the front
  const LEFT_OVER_RIGHT = 0.04; // at equal distance the left card is nearer
  const NEAR_POWER = 5; // how long a card holds upright as it passes the front
  const FADE_FROM = 0.3; // the front card starts to hand over this far out

  const OMEGA = 15; // spring rate, rad/s: one step rests in about 640 ms
  const REST_DELTA = 0.001; // positions
  const REST_SPEED = 0.01; // positions per second

  /* Signed distance of card i from the front of an n-card ring, the short way
     round: -n/2 <= d < n/2. */
  function wrapOffset(i, position, n) {
    const half = n / 2;
    let d = (i - position) % n;
    if (d < -half) d += n;
    else if (d >= half) d -= n;
    return d;
  }

  /* The turn of a card within one position of the front, as a share of a whole
     step: 0 at the front, 1 (and rising at the same rate as beyond it) one
     position out, and close to 0 for the first half. A card passing through
     the front therefore pauses upright, and where it hands over to the next
     the two lie almost on top of each other. */
  function easeNearFront(distance) {
    return Math.pow(distance, NEAR_POWER) * (NEAR_POWER - (NEAR_POWER - 1) * distance);
  }

  /* How a card at offset d sits. rotate is CSS degrees about the ring: colours
     after the front one hang to the right, which is anticlockwise (negative).
     depth is 0 at the front and falls away behind it. shade is the opacity of
     the black over the card, opacity the card's own, labelOpacity its name's.
     opts: step (degrees per position), visible (cards shown each side) and
     spread (0 closed deck .. 1 fanned).

     Opacity does two things. Past the last visible position it takes the card
     away. In front it hands over to the next card: the nearest card is on top
     until its neighbour is as near (a little later on the left, which wins
     ties), and it fades to half by then, where the neighbour takes over on top
     at half and fades in. What shows is a steady fade from one colour to the
     next, although each card's own opacity steps from a half to 1 as it goes
     under. */
  function cardState(d, opts) {
    const step = opts && opts.step != null ? opts.step : STEP_DEG;
    const visible = opts && opts.visible != null ? opts.visible : VISIBLE;
    const spread = opts && opts.spread != null ? opts.spread : 1;
    const distance = Math.abs(d);
    // 0 while in view, 1 once tucked away one position past the last visible.
    const past = Math.min(Math.max(distance - visible, 0), 1);
    const steps = Math.min(distance < 1 ? easeNearFront(distance) : distance, visible);
    const turn = (steps * step + TUCK_DEG * past * (2 - past)) * spread;
    const handover = (d < 0 ? 1 + LEFT_OVER_RIGHT : 1 - LEFT_OVER_RIGHT) / 2;
    let opacity = 1 - past;
    if (visible > 0 && distance > FADE_FROM && distance < handover) {
      opacity = 1 - (0.5 * (distance - FADE_FROM)) / (handover - FADE_FROM);
    }
    return {
      rotate: turn === 0 ? 0 : d > 0 ? -turn : turn,
      depth: 0 - distance - LEFT_OVER_RIGHT * d,
      shade: Math.min(distance, SHADE_STEPS) * SHADE_PER_STEP,
      opacity: opacity,
      labelOpacity: Math.max(0, 1 - distance / LABEL_REACH),
    };
  }

  /* The whole-number position nearest to `position` that puts colour `index`
     in front. */
  function shortestTarget(position, index, n) {
    return Math.round(position + wrapOffset(index, position, n));
  }

  /* One step of a critically damped spring, solved exactly, so the path does
     not depend on the frame rate. state is { x, v } with v per second; dt is
     in milliseconds. Returns the new { x, v, atRest }; at rest x is exactly
     the target. */
  function springStep(state, target, dt, opts) {
    const omega = (opts && opts.omega) || OMEGA;
    const restDelta = (opts && opts.restDelta) || REST_DELTA;
    const restSpeed = (opts && opts.restSpeed) || REST_SPEED;
    const t = dt / 1000;
    const offset = state.x - target;
    const drive = state.v + omega * offset;
    const decay = Math.exp(-omega * t);
    const x = (offset + drive * t) * decay;
    const v = (state.v - drive * omega * t) * decay;
    if (Math.abs(x) < restDelta && Math.abs(v) < restSpeed) return { x: target, v: 0, atRest: true };
    return { x: target + x, v: v, atRest: false };
  }

  /* How far open the deck is `elapsed` ms after it starts to open: the same
     spring released from closed (0) toward fanned (1). */
  function openProgress(elapsed, opts) {
    if (elapsed <= 0) return 0;
    const omega = (opts && opts.omega) || OMEGA;
    const t = (omega * elapsed) / 1000;
    const left = (1 + t) * Math.exp(-t);
    return left < REST_DELTA ? 1 : 1 - left;
  }

  /* Hover with intent. Feed it every pointer position with the card under it
     (`key`, null for none or for the front card) and the time in ms; call move
     again from a timer while the pointer is still. enter and move return the
     key to bring forward once the pointer has rested on it for restMs without
     straying more than slopPx, else null. After changed(x, y) nothing fires
     until the pointer has moved rearmPx from there, so the deck cannot run
     away as new cards arrive under a still pointer. */
  function hoverIntent(opts) {
    const restMs = (opts && opts.restMs) || 90;
    const slopPx = (opts && opts.slopPx) || 6;
    const rearmPx = (opts && opts.rearmPx) || 8;
    let key = null;
    let anchor = null; // where and when the present rest began
    let hold = null; // where the pointer was at the last change
    let fired = false;

    function far(x, y, from, limit) {
      const dx = x - from.x;
      const dy = y - from.y;
      return dx * dx + dy * dy >= limit * limit;
    }

    function move(nextKey, x, y, time) {
      if (hold) {
        if (!far(x, y, hold, rearmPx)) return null;
        hold = null;
        anchor = null;
      }
      if (nextKey !== key || !anchor || far(x, y, anchor, slopPx + 0.001)) {
        key = nextKey;
        anchor = { x: x, y: y, time: time };
        fired = false;
        return null;
      }
      if (key === null || fired || time - anchor.time < restMs) return null;
      fired = true;
      return key;
    }

    return {
      restMs: restMs,
      enter: move,
      move: move,
      leave: function () {
        key = null;
        anchor = null;
        fired = false;
      },
      changed: function (x, y) {
        hold = { x: x, y: y };
        key = null;
        anchor = null;
        fired = false;
      },
      /* True while a rest is being timed, so the caller knows to check back. */
      waiting: function () {
        return !hold && key !== null && !fired;
      },
    };
  }

  const api = {
    wrapOffset: wrapOffset,
    cardState: cardState,
    shortestTarget: shortestTarget,
    springStep: springStep,
    openProgress: openProgress,
    hoverIntent: hoverIntent,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof customElements === 'undefined' || customElements.get('swatch-fan')) return;

  const STAGGER_MS = 20; // opening: each card back starts this much later
  const OPEN_DELAY_MS = 150; // a beat with the deck closed, clear of the page's own loading
  const DEPTH_PX = 8; // translateZ per position of depth
  const LEAN_DEG = 3;
  const LEAN_PX_X = 5; // together at most 6 px
  const LEAN_PX_Y = 3;
  const LEAN_MS = 110; // time constant of the lean's ease
  const DRAG_PX = 56; // touch drag per position
  const DRAG_START_PX = 6;
  const FLICK_S = 0.12; // a released drag carries on for this much of its speed
  const FLICK_MAX = 3; // and no more than this many positions
  const SWALLOW_MS = 400; // how long after a drag its own click may still arrive
  const NOMINAL_FRAME_MS = 1000 / 60;
  const MAX_FRAME_MS = 64;
  const AWAY = 'u-fan__card--away';

  function clamp(value, low, high) {
    return Math.min(Math.max(value, low), high);
  }

  function mod(value, n) {
    return ((value % n) + n) % n;
  }

  customElements.define(
    'swatch-fan',
    class SwatchFan extends HTMLElement {
      connectedCallback() {
        if (!this.cards) this.setUp();
        if (!this.cards.length) return;
        this.listen();
      }

      disconnectedCallback() {
        if (!this.cards || !this.cards.length) return;
        this.abort.abort();
        this.sight.disconnect();
        this.size.disconnect();
        window.clearTimeout(this.hoverTimer);
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
      }

      setUp() {
        this.cards = Array.from(this.querySelectorAll('[data-fan-card]')).map((el) => ({
          el: el,
          link: el.querySelector('a'),
          label: el.querySelector('.u-swatch__label'),
          shade: el.querySelector('[data-fan-shade]'),
          code: el.dataset.code,
          name: el.dataset.name,
          price: el.dataset.price,
          // What was last written, so an unchanged card costs nothing.
          away: false,
          transform: '',
          opacity: '',
          shadeOpacity: '',
          labelOpacity: '',
        }));
        const n = this.cards.length;
        if (!n) return;

        this.indexOf = new Map(this.cards.map((card, index) => [card.el, index]));
        this.stage = this.querySelector('[data-fan-stage]');
        this.deck = this.querySelector('[data-fan-deck]');
        this.nameEl = this.querySelector('[data-fan-name]');
        this.codeEl = this.querySelector('[data-fan-code]');
        this.priceEl = this.querySelector('[data-fan-price]');
        this.addEl = this.querySelector('[data-fan-add]');
        this.liveEl = this.querySelector('[data-fan-live]');

        // index is the colour chosen (what the bar shows and Add adds); position
        // chases target, which is that colour as a whole number the short way round.
        this.index = Math.max(
          0,
          this.cards.findIndex((card) => card.el.hasAttribute('data-fan-front'))
        );
        this.position = this.index;
        this.target = this.index;
        this.velocity = 0;
        this.resting = true;
        this.settled = this.index;

        this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        // The inline script in the snippet closed the deck before first paint;
        // it opens once, when it is first seen.
        this.opened = this.motion.matches || !this.classList.contains('u-fan--closed');
        this.opening = false;
        this.openClock = 0;

        this.lean = { x: 0, y: 0, toX: 0, toY: 0 };
        this.deckTransform = '';
        this.box = null; // the stage in page coordinates, measured on pointerenter
        this.pointer = { x: 0, y: 0 };
        this.intent = hoverIntent();
        this.hoverTimer = 0;
        this.drag = null;
        this.swallowUntil = 0;

        this.onScreen = false;
        this.frame = 0;
        this.last = null;
        this.tick = this.tick.bind(this);
        this.checkHover = this.checkHover.bind(this);

        this.readVisible();
        // The same pose the stylesheet drew, now as inline styles the loop owns.
        this.render();
        this.setAttribute('data-fan-ready', '');
      }

      listen() {
        this.abort = new AbortController();
        const on = (target, type, handler, options) =>
          target.addEventListener(type, handler.bind(this), Object.assign({ signal: this.abort.signal }, options));

        on(this.stage, 'pointerenter', this.onPointerEnter);
        on(this.stage, 'pointermove', this.onPointerMove);
        on(this.stage, 'pointerleave', this.onPointerLeave);
        on(this.stage, 'pointerdown', this.onPointerDown);
        on(this.stage, 'pointerup', this.onPointerUp);
        on(this.stage, 'pointercancel', this.onPointerCancel);
        on(this.stage, 'click', this.onClick);
        on(this, 'keydown', this.onKeyDown);
        on(this.querySelector('[data-fan-prev]'), 'click', () => this.step(-1));
        on(this.querySelector('[data-fan-next]'), 'click', () => this.step(1));
        on(document, 'visibilitychange', () => this.kick());
        on(document, 'colour-matcher:added', this.onAdded);
        on(this.motion, 'change', this.onMotionChange);

        this.sight = new IntersectionObserver(
          (entries) => {
            const entry = entries[entries.length - 1];
            this.onScreen = entry.isIntersecting;
            if (!this.opened && entry.intersectionRatio >= 0.4) {
              this.opened = true;
              this.opening = true;
              this.openClock = -OPEN_DELAY_MS;
            }
            if (this.onScreen) this.kick();
            else this.pause();
          },
          { threshold: [0, 0.4] }
        );
        this.sight.observe(this.stage);

        // A breakpoint changes how many cards show; the stylesheet says how many.
        this.size = new ResizeObserver(() => {
          const before = this.visible;
          this.readVisible();
          this.box = null;
          if (this.visible !== before) this.render();
        });
        this.size.observe(this);
      }

      /* ---------- Public ---------- */

      /* Bring the colour with this code to the front. False when it is not in the fan. */
      showCode(code) {
        if (!this.cards) return false;
        const wanted = String(code).trim().toUpperCase();
        const index = this.cards.findIndex((card) => card.code.toUpperCase() === wanted);
        if (index === -1) return false;
        this.goTo(index);
        return true;
      }

      /* ---------- Choosing a colour ---------- */

      goTo(index) {
        if (index === this.index) return;
        this.target = shortestTarget(this.position, index, this.cards.length);
        this.choose(index);
      }

      step(by) {
        this.target += by;
        this.choose(mod(this.target, this.cards.length));
      }

      /* The colour the bar shows, Add adds and the tab key reaches. */
      select(index) {
        if (index === this.index) return;
        const from = this.cards[this.index];
        const to = this.cards[index];
        this.index = index;
        from.el.setAttribute('aria-hidden', 'true');
        from.link.tabIndex = -1;
        to.el.removeAttribute('aria-hidden');
        to.link.tabIndex = 0;
        // Focus follows the front card when it was on the last one.
        if (document.activeElement === from.link) to.link.focus({ preventScroll: true });
        this.showInBar(to);
      }

      choose(index) {
        this.select(index);
        // Hover stays off until the pointer moves away from where it is now.
        this.intent.changed(this.pointer.x, this.pointer.y);
        window.clearTimeout(this.hoverTimer);
        this.resting = false;
        if (this.motion.matches || !this.onScreen) this.arrive();
        else this.kick();
      }

      showInBar(card) {
        this.nameEl.textContent = card.name;
        this.codeEl.textContent = card.code;
        this.priceEl.textContent = card.price;
        const add = this.addEl;
        const label = 'Add ColorFill ' + card.code + ', ' + card.name;
        add.dataset.code = card.code;
        add.dataset.name = label;
        add.setAttribute('aria-label', label);
        // "Added" belonged to the last colour.
        if (add.dataset.state === 'success') delete add.dataset.state;
        // colour-matcher-cart.js redraws every Add button, this one for its new code.
        document.dispatchEvent(new Event('draw.dt'));
      }

      /* An add that finishes after the colour has changed must not leave
         "Added" on a colour that was not. */
      onAdded(event) {
        const code = event.detail && event.detail.code;
        if (code === this.addEl.dataset.code || this.addEl.dataset.state !== 'success') return;
        delete this.addEl.dataset.state;
        document.dispatchEvent(new Event('draw.dt'));
      }

      /* The spring has come to rest (or there is no spring): land exactly. */
      arrive() {
        const n = this.cards.length;
        this.target = mod(Math.round(this.target), n);
        this.position = this.target;
        this.velocity = 0;
        this.resting = true;
        if (!this.frame) this.render();
        if (this.settled === this.index) return;
        this.settled = this.index;
        const card = this.cards[this.index];
        this.liveEl.textContent = card.name + ', ColorFill ' + card.code + ', in stock, ' + card.price;
        this.dispatchEvent(new CustomEvent('swatch-fan:change', { bubbles: true, detail: { code: card.code } }));
      }

      /* ---------- The loop ---------- */

      kick() {
        if (this.frame || !this.onScreen || document.hidden) return;
        this.last = null;
        this.frame = requestAnimationFrame(this.tick);
      }

      pause() {
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
      }

      tick(now) {
        this.frame = 0;
        // The first frame after a start has no last frame to measure from.
        const dt = this.last === null ? NOMINAL_FRAME_MS : clamp(now - this.last, 0, MAX_FRAME_MS);
        this.last = now;
        let moving = false;

        if (this.opening) {
          this.openClock += dt;
          if (openProgress(this.openClock - STAGGER_MS * (this.visible + 1)) === 1) this.opening = false;
          else moving = true;
        }

        if (!this.resting && !(this.drag && this.drag.active)) {
          const next = springStep({ x: this.position, v: this.velocity }, this.target, dt);
          this.position = next.x;
          this.velocity = next.v;
          if (next.atRest) this.arrive();
          else moving = true;
        }

        if (this.easeLean(dt)) moving = true;

        this.render();
        if (moving && this.onScreen && !document.hidden) this.frame = requestAnimationFrame(this.tick);
      }

      easeLean(dt) {
        const lean = this.lean;
        if (lean.x === lean.toX && lean.y === lean.toY) return false;
        const k = 1 - Math.exp(-dt / LEAN_MS);
        lean.x += (lean.toX - lean.x) * k;
        lean.y += (lean.toY - lean.y) * k;
        if (Math.abs(lean.toX - lean.x) < 0.002) lean.x = lean.toX;
        if (Math.abs(lean.toY - lean.y) < 0.002) lean.y = lean.toY;
        return lean.x !== lean.toX || lean.y !== lean.toY;
      }

      /* Writes transform and opacity only, and only where they changed. A card
         past the last visible position gets the away class instead (hidden, so
         it cannot be hovered or clicked) and is not written to until it returns. */
      render() {
        const n = this.cards.length;
        const visible = this.visible;
        const options = { visible: visible, spread: this.opened && !this.opening ? 1 : 0 };
        for (let i = 0; i < n; i++) {
          const card = this.cards[i];
          const d = wrapOffset(i, this.position, n);
          const distance = Math.abs(d);
          const away = distance >= visible + 1;
          if (away !== card.away) {
            card.away = away;
            card.el.classList.toggle(AWAY, away);
          }
          if (away) continue;

          if (this.opening) options.spread = openProgress(this.openClock - STAGGER_MS * distance);
          const state = cardState(d, options);
          const z = (visible + 2 + state.depth) * DEPTH_PX;
          const transform = 'rotate(' + state.rotate.toFixed(3) + 'deg) translateZ(' + z.toFixed(2) + 'px)';
          const opacity = state.opacity.toFixed(3);
          const shadeOpacity = state.shade.toFixed(3);
          const labelOpacity = state.labelOpacity.toFixed(3);
          if (transform !== card.transform) card.el.style.transform = card.transform = transform;
          if (opacity !== card.opacity) card.el.style.opacity = card.opacity = opacity;
          if (shadeOpacity !== card.shadeOpacity) card.shade.style.opacity = card.shadeOpacity = shadeOpacity;
          if (labelOpacity !== card.labelOpacity) card.label.style.opacity = card.labelOpacity = labelOpacity;
        }

        const lean = this.lean;
        const deckTransform =
          'translate3d(' +
          (lean.x * LEAN_PX_X).toFixed(2) +
          'px, ' +
          (lean.y * LEAN_PX_Y).toFixed(2) +
          'px, 0) rotate(' +
          (0 - lean.x * LEAN_DEG).toFixed(3) +
          'deg)';
        if (deckTransform !== this.deckTransform) this.deck.style.transform = this.deckTransform = deckTransform;
      }

      /* How many cards show each side: the stylesheet's number for this width,
         less when the ring is too short to hide a card going round the back. */
      readVisible() {
        const styled = parseInt(getComputedStyle(this).getPropertyValue('--fan-visible'), 10);
        const room = Math.floor(this.cards.length / 2 - 1);
        this.visible = clamp(isNaN(styled) ? VISIBLE : styled, 0, Math.max(room, 0));
      }

      onMotionChange() {
        if (!this.motion.matches) return;
        this.opened = true;
        this.opening = false;
        this.lean.x = this.lean.toX = 0;
        this.lean.y = this.lean.toY = 0;
        this.pause();
        this.arrive();
        this.render();
      }

      /* ---------- Mouse: hover with intent, lean, click ---------- */

      /* The card under an event target, as its index; null for none, for the
         chosen card, and while it is out of view. */
      keyAt(target) {
        const el = target && target.closest ? target.closest('[data-fan-card]') : null;
        const index = el ? this.indexOf.get(el) : undefined;
        return index === undefined || index === this.index ? null : index;
      }

      measure() {
        const rect = this.stage.getBoundingClientRect();
        this.box = {
          x: rect.left + window.scrollX + rect.width / 2,
          y: rect.top + window.scrollY + rect.height / 2,
          halfWidth: rect.width / 2 || 1,
          halfHeight: rect.height / 2 || 1,
        };
      }

      leanToward(event) {
        if (this.motion.matches) return;
        if (!this.box) this.measure();
        this.lean.toX = clamp((event.pageX - this.box.x) / this.box.halfWidth, -1, 1);
        this.lean.toY = clamp((event.pageY - this.box.y) / this.box.halfHeight, -1, 1);
        this.kick();
      }

      onPointerEnter(event) {
        if (event.pointerType !== 'mouse') return;
        // Once per visit, outside the frame loop: the page may have moved the fan.
        this.measure();
        this.onPointerMove(event);
      }

      onPointerMove(event) {
        if (event.pointerType !== 'mouse') {
          this.onDragMove(event);
          return;
        }
        this.pointer.x = event.clientX;
        this.pointer.y = event.clientY;
        this.leanToward(event);
        this.hover(this.keyAt(event.target), event.timeStamp);
      }

      onPointerLeave(event) {
        if (event.pointerType !== 'mouse') return;
        this.lean.toX = 0;
        this.lean.toY = 0;
        this.intent.leave();
        window.clearTimeout(this.hoverTimer);
        this.kick();
      }

      hover(key, time) {
        window.clearTimeout(this.hoverTimer);
        const hit = this.intent.move(key, this.pointer.x, this.pointer.y, time);
        if (hit !== null) this.goTo(hit);
        else if (this.intent.waiting()) this.hoverTimer = window.setTimeout(this.checkHover, this.intent.restMs);
      }

      /* The pointer has been still: look again at what is under it, since the
         deck may have turned since the last move. */
      checkHover() {
        const under = document.elementFromPoint(this.pointer.x, this.pointer.y);
        this.hover(under && this.stage.contains(under) ? this.keyAt(under) : null, performance.now());
      }

      onClick(event) {
        // The click a browser sends as a drag is let go is not a click on a card.
        if (event.timeStamp < this.swallowUntil) {
          this.swallowUntil = 0;
          event.preventDefault();
          return;
        }
        const key = this.keyAt(event.target);
        // The chosen card is a link to its colour; any other card comes forward.
        if (key === null) return;
        event.preventDefault();
        this.pointer.x = event.clientX;
        this.pointer.y = event.clientY;
        this.goTo(key);
      }

      /* ---------- Touch: drag to scrub ---------- */

      onPointerDown(event) {
        this.swallowUntil = 0;
        if (event.pointerType === 'mouse' || !event.isPrimary) return;
        this.drag = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          from: this.position,
          active: false,
          time: event.timeStamp,
          speed: 0,
        };
      }

      onDragMove(event) {
        const drag = this.drag;
        if (!drag || event.pointerId !== drag.id) return;
        const dx = event.clientX - drag.x;
        if (!drag.active) {
          const dy = event.clientY - drag.y;
          if (Math.abs(dx) < DRAG_START_PX || Math.abs(dx) <= Math.abs(dy)) return;
          // Start from here and from wherever the spring had got to: no jump.
          drag.active = true;
          drag.x = event.clientX;
          drag.from = this.position;
          drag.time = event.timeStamp;
          // A finger is held to the stage already; a pen needs asking, and may have lifted.
          try {
            this.stage.setPointerCapture(drag.id);
          } catch (error) {
            // Nothing to hold: the release still arrives while the pointer is over the fan.
          }
          this.resting = false;
          return;
        }
        const position = drag.from - dx / DRAG_PX;
        const elapsed = event.timeStamp - drag.time;
        if (elapsed > 0) {
          const speed = ((position - this.position) / elapsed) * 1000;
          drag.speed += (speed - drag.speed) * 0.5;
        }
        drag.time = event.timeStamp;
        this.position = position;
        this.velocity = 0;
        // The bar follows the nearest colour as the deck is scrubbed.
        this.select(mod(Math.round(position), this.cards.length));
        this.kick();
      }

      onPointerUp(event) {
        const drag = this.drag;
        if (!drag || event.pointerId !== drag.id) return;
        this.drag = null;
        if (!drag.active) return;
        this.swallowUntil = event.timeStamp + SWALLOW_MS;
        // A finger that stopped before lifting throws nothing.
        const speed = event.timeStamp - drag.time > 80 ? 0 : drag.speed;
        this.release(speed);
      }

      onPointerCancel(event) {
        const drag = this.drag;
        if (!drag || event.pointerId !== drag.id) return;
        this.drag = null;
        if (drag.active) this.release(0);
      }

      /* Let go of a scrub: settle on the colour the throw would reach, carrying
         its speed into the spring. */
      release(speed) {
        this.velocity = speed;
        this.target = Math.round(this.position + clamp(speed * FLICK_S, -FLICK_MAX, FLICK_MAX));
        this.select(mod(this.target, this.cards.length));
        this.resting = false;
        if (this.motion.matches) this.arrive();
        else this.kick();
      }

      /* ---------- Keyboard ---------- */

      onKeyDown(event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const arrowKey = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        // A held key steps once: neither the arrow keys nor Enter on an arrow button repeat.
        if (event.repeat) {
          const onButton = event.target.closest('[data-fan-prev], [data-fan-next]');
          if (arrowKey || (onButton && event.key === 'Enter')) event.preventDefault();
          return;
        }
        if (!arrowKey) return;
        event.preventDefault();
        this.step(event.key === 'ArrowLeft' ? -1 : 1);
      }
    }
  );
})();
