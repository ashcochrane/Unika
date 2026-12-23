/**
 * The home hero's swatch fan: the ColorFill colours in stock, hung on one ring
 * and fanned out like a laminate sample deck (snippets/swatch-fan.liquid).
 *
 * The colours are a ring list and one number, `position`, says which is in
 * front. Card i sits at offset d = wrapOffset(i, position, n) and everything
 * about it is cardState(d), so a card crossing from one side to the other
 * passes through the front. Bringing a colour forward is one spring on
 * `position`: the whole deck turns as one, 11 degrees a position.
 *
 * Only the order of the two cards in front has to change as it turns, and no
 * card is ever see-through for it. The card leaving stays on top while a copy
 * of the card arriving (its "ghost") fades in above it, with the shadow that
 * card would cast on the one leaving (the "cast") and the part of the ring the
 * one leaving hides. When they are solid the real card takes the top and they
 * are dropped: the picture before and after is the same, but for the
 * antialiasing along the ghost's edge.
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
  // The handover in front, measured by how far the leaving card (on the left)
  // has gone: the arriving card's ghost fades in from HAND_FROM and is solid at
  // HAND_TO, where the arriving card itself takes the top.
  const HAND_FROM = 0.26;
  const HAND_TO = 0.76;
  // Depth falls with distance from the front. This only breaks the tie: of two
  // cards as far out, the left one is nearer. Small, so a left card never
  // comes over a right card that is a whole position closer to the front.
  const LEFT_OVER_RIGHT = 0.04;
  const LABEL_REACH = 1 - HAND_TO; // a label is gone before its card stops being on top

  const OMEGA = 15; // spring rate, rad/s: one step rests in about 640 ms
  const REST_DELTA = 0.001; // positions
  const REST_SPEED = 0.01; // positions per second

  const FLICK_S = 0.12; // a released drag carries on for this much of its speed
  const FLICK_MAX = 3; // and no more than this many positions

  /* Signed distance of card i from the front of an n-card ring, the short way
     round: -n/2 <= d < n/2. */
  function wrapOffset(i, position, n) {
    const half = n / 2;
    let d = (i - position) % n;
    if (d < -half) d += n;
    else if (d >= half) d -= n;
    return d;
  }

  /* How a card at offset d sits. rotate is CSS degrees about the ring: colours
     after the front one hang to the right, which is anticlockwise (negative).
     depth is 0 at the front and falls away behind it, a touch faster on the
     right.
     shade is the opacity of the black over the card, opacity the card's own
     (1 anywhere in the fan; it only takes a card away past the last visible
     position), labelOpacity its name's.
     top is true for the one card nearest of all; the element draws it a whole
     position nearer still, so the order in front never hangs on two depths a
     hair apart. ghost is the opacity of the card's copy drawn above the top
     card: more than 0 only for the card arriving on the right while the card
     leaving is still on top.
     opts: step (degrees per position), visible (cards shown each side) and
     spread (0 closed deck .. 1 fanned). */
  function cardState(d, opts) {
    const step = opts && opts.step != null ? opts.step : STEP_DEG;
    const visible = opts && opts.visible != null ? opts.visible : VISIBLE;
    const spread = opts && opts.spread != null ? opts.spread : 1;
    const distance = Math.abs(d);
    // 0 while in view, 1 once tucked away one position past the last visible.
    const past = Math.min(Math.max(distance - visible, 0), 1);
    const turn = (Math.min(distance, visible) * step + TUCK_DEG * past * (2 - past)) * spread;
    const opacity = 1 - past;
    const top = d <= 0 ? distance <= HAND_TO : distance < 1 - HAND_TO;
    let ghost = 0;
    if (d > 0 && !top && distance < 1 - HAND_FROM) {
      // How far through the handover: the leaving card is 1 - distance out.
      const through = (1 - distance - HAND_FROM) / (HAND_TO - HAND_FROM);
      ghost = through * through * (3 - 2 * through) * opacity;
    }
    return {
      rotate: turn === 0 ? 0 : d > 0 ? -turn : turn,
      depth: 0 - distance - LEFT_OVER_RIGHT * d,
      shade: Math.min(distance, SHADE_STEPS) * SHADE_PER_STEP,
      opacity: opacity,
      labelOpacity: Math.max(0, 1 - distance / LABEL_REACH),
      top: top,
      ghost: ghost,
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

  /* A computed box-shadow list split into the shadows drawn inside the box and
     the ones cast outside it; 'none' for a side with nothing. */
  function splitShadows(value) {
    const inside = [];
    const outside = [];
    String(value || '')
      .split(/,(?![^(]*\))/)
      .forEach((shadow) => {
        const one = shadow.trim();
        if (!one || one === 'none') return;
        (/\binset\b/.test(one) ? inside : outside).push(one);
      });
    return { inset: inside.join(', ') || 'none', drop: outside.join(', ') || 'none' };
  }

  /* Where a drag let go at `speed` (positions per second) should settle, and
     the speed to hand the spring. The target is the colour the throw would
     reach, at most FLICK_MAX away. The spring cannot stop a faster approach
     than OMEGA times the distance left without running past, so a hard flick
     (whose distance is capped) hands over no more than that. */
  function throwTo(position, speed) {
    const reach = Math.min(Math.max(speed * FLICK_S, -FLICK_MAX), FLICK_MAX);
    const target = Math.round(position + reach);
    const toGo = target - position;
    const most = OMEGA * Math.abs(toGo);
    let velocity = speed;
    if (speed * toGo > 0 && Math.abs(speed) > most) velocity = speed > 0 ? most : -most;
    return { target: target, velocity: velocity };
  }

  /* Hover with intent. Feed it every pointer position with the card under it
     (`key`, null for none or for the front card) and the time in ms; call move
     again from a timer while the pointer is still. enter and move return the
     key to bring forward once the pointer has rested on it for restMs without
     straying more than slopPx, else null. After changed(x, y) nothing fires
     until the pointer has moved rearmPx from there, so the deck cannot run
     away as new cards arrive under a still pointer. (A card the lean carries
     under a resting pointer is another matter: the rest starts again on it.)
     changed(x, y, true) says the change was hover's own: until the pointer has
     moved that far,
     held(x, y) is true, and a click belongs to the card hover brought forward
     and not to whichever card has since slid under the pointer. */
  // (settling() below is the same hold, for the first moments after the change.)
  function hoverIntent(opts) {
    const restMs = (opts && opts.restMs) || 90;
    const slopPx = (opts && opts.slopPx) || 6;
    const rearmPx = (opts && opts.rearmPx) || 8;
    const settleMs = (opts && opts.settleMs) || 800;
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
      changed: function (x, y, byHover, time) {
        hold = { x: x, y: y, byHover: byHover === true, time: time || 0 };
        key = null;
        anchor = null;
        fired = false;
      },
      held: function (x, y) {
        return hold !== null && hold.byHover && !far(x, y, hold, rearmPx);
      },
      /* True while held and the card hover chose (at `time`, the fourth
         argument of changed) is still on its way to the front: a spring takes
         under settleMs. */
      settling: function (x, y, time) {
        return hold !== null && hold.byHover && !far(x, y, hold, rearmPx) && time - hold.time < settleMs;
      },
      /* True while a rest is being timed, so the caller knows to check back. */
      waiting: function () {
        return !hold && key !== null && !fired;
      },
    };
  }

  /* What a click on the stage does. Cards are named by index, null for none.
     pressed is the card the button went down on (the deck may have turned
     since) and under the card the click landed on; a click made from the
     keyboard (byKey) has no press and always lands on the front card's link.
     held and settling are hoverIntent's, for where the click landed.
     Returns { follow, goTo }: follow false stops the link under the click,
     goTo is the card to bring forward, or null. */
  function clickOutcome(click) {
    const under = click.under === click.front ? null : click.under;
    let key = !click.byKey && click.pressed !== undefined ? click.pressed : under;
    if (key === click.front) key = null;
    if (key === null) {
      // The chosen card is a link to its colour. Never follow the link of any
      // other card; nor the chosen one's while hover is still bringing it to
      // the pointer, since that click was aimed at a card to bring forward and
      // it is coming. Enter on the focused link always follows it.
      return { follow: under === null && !(click.settling && !click.byKey), goTo: null };
    }
    // Hover has just brought a card forward and the pointer has not moved: the
    // click is for that card, already chosen, not for the one that has slid
    // under the pointer since.
    return { follow: false, goTo: click.held ? null : key };
  }

  const api = {
    wrapOffset: wrapOffset,
    cardState: cardState,
    shortestTarget: shortestTarget,
    springStep: springStep,
    openProgress: openProgress,
    throwTo: throwTo,
    splitShadows: splitShadows,
    hoverIntent: hoverIntent,
    clickOutcome: clickOutcome,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof customElements === 'undefined' || customElements.get('swatch-fan')) return;

  const STAGGER_MS = 20; // opening: each card back starts this much later
  const OPEN_DELAY_MS = 150; // a beat with the deck closed, clear of the page's own loading
  const DEPTH_PX = 8; // translateZ per position of depth
  const GHOST_DEPTH = 2; // a ghost is drawn here, above the top card (which is at most 1)
  const CAST_DEPTH = 1.5; // and the shadow it casts on the top card between the two
  const RING_DEPTH = 1.25; // and, under both, the ring where it will show over the top card
  const NOTE_MS = 6000; // how long a refusal for a colour no longer in front stays up
  const LEAN_DEG = 3;
  const LEAN_PX_X = 5; // together at most 6 px
  const LEAN_PX_Y = 3;
  const LEAN_MS = 110; // time constant of the lean's ease
  const DRAG_PX = 56; // touch drag per position
  const DRAG_START_PX = 6;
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
        window.clearTimeout(this.noteTimer);
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
      }

      setUp() {
        this.cards = Array.from(this.querySelectorAll('[data-fan-card]')).map((el) => ({
          el: el,
          link: el.querySelector('a'),
          label: el.querySelector('.u-fan__label'),
          rotate: 0,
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
          ghost: null,
        }));
        const n = this.cards.length;
        if (!n) return;

        // Each card's ghost: a copy that can be drawn above the top card while
        // the card itself is still under it (cardState). Hidden until then, and
        // nothing a pointer, the keyboard or a screen reader can reach. The
        // ghost lies exactly over its card, so it must not cast the card's
        // shadow a second time: it keeps only what is drawn inside the card.
        // What the card would cast on the top card is the one "cast": an empty
        // box with that shadow, turned like the ghost, inside a clip the shape
        // of the top card.
        const face = this.cards[0].el.querySelector('.u-swatch');
        const shadows = splitShadows(face ? getComputedStyle(face).boxShadow : '');
        const ghosts = document.createDocumentFragment();
        const castEl = document.createElement('li');
        castEl.className = 'u-fan__card u-fan__cast ' + AWAY;
        castEl.setAttribute('aria-hidden', 'true');
        const castBox = document.createElement('span');
        castBox.className = 'u-fan__cast-box';
        castBox.style.boxShadow = shadows.drop;
        castEl.appendChild(castBox);
        ghosts.appendChild(castEl);
        this.cast = { el: castEl, box: castBox, on: false, transform: '', opacity: '', turn: '' };
        this.cards.forEach((card) => {
          const el = card.el.cloneNode(true);
          const copy = el.querySelector('.u-swatch');
          if (copy) copy.style.boxShadow = shadows.inset;
          ['data-fan-card', 'data-fan-front', 'data-code', 'data-name', 'data-price'].forEach((name) =>
            el.removeAttribute(name)
          );
          el.setAttribute('aria-hidden', 'true');
          el.setAttribute('inert', '');
          el.classList.add('u-fan__ghost', AWAY);
          const link = el.querySelector('a');
          link.removeAttribute('href');
          link.tabIndex = -1;
          card.ghost = {
            el: el,
            shade: el.querySelector('[data-fan-shade]'),
            on: false,
            transform: '',
            opacity: '',
            shadeOpacity: '',
          };
          ghosts.appendChild(el);
        });
        this.cards[0].el.parentNode.appendChild(ghosts);

        // The ring shows over every card but the top one, so the part of it the
        // card leaving hides has to come in with the ghost too: a copy of the
        // ring just above the top card, under the ghost and its shadow.
        const ring = this.querySelector('.u-fan__ring');
        this.ring = null;
        if (ring) {
          const el = ring.cloneNode(false);
          el.classList.add(AWAY);
          ring.parentNode.insertBefore(el, ring.nextSibling);
          this.ring = { el: el, on: false, transform: '', opacity: '' };
        }

        this.indexOf = new Map(this.cards.map((card, index) => [card.el, index]));
        this.stage = this.querySelector('[data-fan-stage]');
        this.deck = this.querySelector('[data-fan-deck]');
        this.nameEl = this.querySelector('[data-fan-name]');
        this.codeEl = this.querySelector('[data-fan-code]');
        this.priceEl = this.querySelector('[data-fan-price]');
        this.addEl = this.querySelector('[data-fan-add]');
        this.liveEl = this.querySelector('[data-fan-live]');
        this.noteEl = this.querySelector('[data-fan-note]');
        this.noteCode = '';
        this.noteTimer = 0;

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
        this.press = null; // the card a button or finger went down on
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
        // With one colour there are no arrows.
        this.querySelectorAll('[data-fan-prev]').forEach((button) => on(button, 'click', () => this.step(-1)));
        this.querySelectorAll('[data-fan-next]').forEach((button) => on(button, 'click', () => this.step(1)));
        on(document, 'visibilitychange', () => this.kick());
        on(window, 'scroll', this.onScroll, { passive: true });
        on(document, 'colour-matcher:added', () => this.note(''));
        on(document, 'colour-matcher:refused', this.onRefused);
        on(this.motion, 'change', this.onMotionChange);

        this.sight = new IntersectionObserver(
          (entries) => {
            const entry = entries[entries.length - 1];
            this.onScreen = entry.isIntersecting;
            if (!this.opened && entry.intersectionRatio >= 0.4) {
              this.opened = true;
              this.opening = true;
              this.openClock = -OPEN_DELAY_MS;
              // Cards are about to fan out under the pointer, wherever it is.
              this.intent.changed(this.pointer.x, this.pointer.y);
              window.clearTimeout(this.hoverTimer);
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

      /* byHover: the change is hover's own, made at `time` (see hoverIntent). */
      goTo(index, byHover, time) {
        if (index === this.index) return;
        this.target = shortestTarget(this.position, index, this.cards.length);
        this.choose(index, byHover, time);
      }

      step(by) {
        if (this.cards.length < 2) return;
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

      choose(index, byHover, time) {
        this.select(index);
        // Hover stays off until the pointer moves away from where it is now.
        this.intent.changed(this.pointer.x, this.pointer.y, byHover === true, time);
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
        // colour-matcher-cart.js keeps what a button shows per colour code and
        // redraws every Add button on this: Adding, Added or a refusal follows
        // its own colour, and the colour now in front gets its own state.
        document.dispatchEvent(new Event('draw.dt'));
        // Back on the colour the note is about, the bar itself says it.
        if (card.code === this.noteCode) this.note('');
      }

      /* An add that is refused after its colour has left the front: the bar
         now belongs to another colour, so say which colour and why on a line
         under it. (colour-matcher-cart.js reads the refusal out itself.) */
      onRefused(event) {
        const detail = event.detail || {};
        const card = this.cards.find((each) => each.code === detail.code);
        if (!card || !detail.failure || detail.code === this.addEl.dataset.code) return;
        const kind = detail.failure.kind;
        let why = detail.failure.message;
        if (kind === 'soldout') why = 'sold out';
        else if (kind === 'maxed') why = 'no more in stock';
        else if (kind === 'retry') why = 'not added, try again';
        this.note(card.name + ' ' + card.code + ': ' + why, card.code);
      }

      /* Show the line under the bar for a while, or clear it with ''. */
      note(text, code) {
        if (!this.noteEl) return;
        window.clearTimeout(this.noteTimer);
        this.noteCode = text ? code : '';
        this.noteEl.textContent = text;
        this.noteEl.hidden = !text;
        if (text) this.noteTimer = window.setTimeout(() => this.note(''), NOTE_MS);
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

      /* The only place a frame is asked for, and never a second one: there
         cannot be two loops, whoever calls in (a swatch-fan:change listener
         that shows another colour does so from inside tick). */
      schedule() {
        if (!this.frame) this.frame = requestAnimationFrame(this.tick);
      }

      kick() {
        if (this.frame || !this.onScreen || document.hidden) return;
        this.last = null;
        this.schedule();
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
          if (openProgress(this.openClock - STAGGER_MS * (this.visible + 1)) === 1) {
            this.opening = false;
            // The cards have just arrived under the pointer; it has not pointed at one.
            this.intent.changed(this.pointer.x, this.pointer.y);
          } else {
            moving = true;
          }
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
        if (moving && this.onScreen && !document.hidden) this.schedule();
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
         it cannot be hovered or clicked) and is not written to until it
         returns; so does a ghost whenever it is not wanted. */
      render() {
        const n = this.cards.length;
        const visible = this.visible;
        const options = { visible: visible, spread: this.opened && !this.opening ? 1 : 0 };
        // Depths run from 1 (the top card, lifted) down past the last card on
        // the right; this keeps every translateZ above 0.
        const base = (1 + LEFT_OVER_RIGHT) * (visible + 1) + 1;
        let arriving = null; // the one card whose ghost is showing, if any
        for (let i = 0; i < n; i++) {
          const card = this.cards[i];
          const ghost = card.ghost;
          const d = wrapOffset(i, this.position, n);
          const distance = Math.abs(d);
          const away = distance >= visible + 1;
          if (away !== card.away) {
            card.away = away;
            card.el.classList.toggle(AWAY, away);
          }
          let state = null;
          if (!away) {
            if (this.opening) options.spread = openProgress(this.openClock - STAGGER_MS * distance);
            state = cardState(d, options);
            card.rotate = state.rotate;
            const z = (base + state.depth + (state.top ? 1 : 0)) * DEPTH_PX;
            const transform = 'rotate(' + state.rotate.toFixed(3) + 'deg) translateZ(' + z.toFixed(2) + 'px)';
            const opacity = state.opacity.toFixed(3);
            const shadeOpacity = state.shade.toFixed(3);
            const labelOpacity = state.labelOpacity.toFixed(3);
            if (transform !== card.transform) card.el.style.transform = card.transform = transform;
            if (opacity !== card.opacity) card.el.style.opacity = card.opacity = opacity;
            if (shadeOpacity !== card.shadeOpacity) card.shade.style.opacity = card.shadeOpacity = shadeOpacity;
            if (labelOpacity !== card.labelOpacity) card.label.style.opacity = card.labelOpacity = labelOpacity;
          }

          const on = state !== null && state.ghost > 0;
          if (on !== ghost.on) {
            ghost.on = on;
            ghost.el.classList.toggle(AWAY, !on);
          }
          if (!on) continue;
          const lifted =
            'rotate(' + state.rotate.toFixed(3) + 'deg) translateZ(' + ((base + GHOST_DEPTH) * DEPTH_PX).toFixed(2) + 'px)';
          const faint = state.ghost.toFixed(3);
          if (lifted !== ghost.transform) ghost.el.style.transform = ghost.transform = lifted;
          if (faint !== ghost.opacity) ghost.el.style.opacity = ghost.opacity = faint;
          if (card.shadeOpacity !== ghost.shadeOpacity) {
            ghost.shade.style.opacity = ghost.shadeOpacity = card.shadeOpacity;
          }
          arriving = { card: card, top: this.cards[mod(i - 1, n)], opacity: faint };
        }

        // The arriving card's shadow on the top card: clipped to the top card,
        // so it is turned like that card, with the shadow box turned back to
        // lie like the arriving one (11 degrees, but for a deck still opening).
        const cast = this.cast;
        const casting = arriving !== null;
        if (casting !== cast.on) {
          cast.on = casting;
          cast.el.classList.toggle(AWAY, !casting);
        }
        if (casting) {
          const over = arriving.top.rotate;
          const clip =
            'rotate(' + over.toFixed(3) + 'deg) translateZ(' + ((base + CAST_DEPTH) * DEPTH_PX).toFixed(2) + 'px)';
          const turn = 'rotate(' + (arriving.card.rotate - over).toFixed(3) + 'deg)';
          if (clip !== cast.transform) cast.el.style.transform = cast.transform = clip;
          if (arriving.opacity !== cast.opacity) cast.el.style.opacity = cast.opacity = arriving.opacity;
          if (turn !== cast.turn) cast.box.style.transform = cast.turn = turn;
        }
        const ring = this.ring;
        if (ring) {
          if (casting !== ring.on) {
            ring.on = casting;
            ring.el.classList.toggle(AWAY, !casting);
          }
          if (casting) {
            const raised = 'translateZ(' + ((base + RING_DEPTH) * DEPTH_PX).toFixed(2) + 'px)';
            if (raised !== ring.transform) ring.el.style.transform = ring.transform = raised;
            if (arriving.opacity !== ring.opacity) ring.el.style.opacity = ring.opacity = arriving.opacity;
          }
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
        this.pointer.x = event.clientX;
        this.pointer.y = event.clientY;
        // Arriving over the fan is not pointing at a card: the pointer may have
        // been parked here as the page loaded or scrolled. Hover starts once
        // it has travelled a little inside.
        this.intent.changed(this.pointer.x, this.pointer.y);
        window.clearTimeout(this.hoverTimer);
        this.leanToward(event);
      }

      onPointerMove(event) {
        if (event.pointerType !== 'mouse') {
          this.onDragMove(event);
          return;
        }
        this.pointer.x = event.clientX;
        this.pointer.y = event.clientY;
        this.leanToward(event);
        if (this.opening) {
          // The deck is fanning out under the pointer: keep hover off from here.
          this.intent.changed(this.pointer.x, this.pointer.y);
          return;
        }
        // A press is a click on its way, not a rest.
        if (event.buttons) return;
        this.hover(this.keyAt(event.target), event.timeStamp);
      }

      /* The page moved under the pointer: the card there now came to it and is
         not pointed at. Hover starts again once the pointer moves. */
      onScroll() {
        if (!this.onScreen) return;
        this.intent.changed(this.pointer.x, this.pointer.y);
        window.clearTimeout(this.hoverTimer);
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
        if (hit !== null) this.goTo(hit, true, time);
        else if (this.intent.waiting()) this.hoverTimer = window.setTimeout(this.checkHover, this.intent.restMs);
      }

      /* The pointer has been still: look again at what is under it, since the
         deck may have turned since the last move. */
      checkHover() {
        const under = document.elementFromPoint(this.pointer.x, this.pointer.y);
        this.hover(under && this.stage.contains(under) ? this.keyAt(under) : null, performance.now());
      }

      onClick(event) {
        const press = this.press;
        this.press = null;
        // The click a browser sends as a drag is let go is not a click on a card.
        if (event.timeStamp < this.swallowUntil) {
          this.swallowUntil = 0;
          event.preventDefault();
          return;
        }
        const outcome = clickOutcome({
          byKey: event.detail === 0,
          pressed: press ? press.key : undefined,
          under: this.keyAt(event.target),
          front: this.index,
          held: this.intent.held(event.clientX, event.clientY),
          settling: this.intent.settling(event.clientX, event.clientY, event.timeStamp),
        });
        if (!outcome.follow) event.preventDefault();
        if (outcome.goTo === null) return;
        this.pointer.x = event.clientX;
        this.pointer.y = event.clientY;
        this.goTo(outcome.goTo);
      }

      /* ---------- Touch: drag to scrub ---------- */

      onPointerDown(event) {
        this.swallowUntil = 0;
        this.press = { key: this.keyAt(event.target) };
        // From here it is a click: a rest that was being timed must not fire
        // during the press or after it.
        window.clearTimeout(this.hoverTimer);
        this.intent.leave();
        if (event.pointerType === 'mouse' || !event.isPrimary || this.cards.length < 2) return;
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
         as much of its speed into the spring as will not run past (throwTo). */
      release(speed) {
        const thrown = throwTo(this.position, speed);
        this.velocity = thrown.velocity;
        this.target = thrown.target;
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
