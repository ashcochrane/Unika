import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The element as the browser would define it, with just enough of a page: a
// colour sample and two photos, one thumbnail each, in the same order.
let Gallery = null;
vm.runInNewContext(readFileSync(new URL('../../assets/colour-gallery.js', import.meta.url), 'utf8'), {
  HTMLElement: class {},
  customElements: { get: () => undefined, define: (name, element) => (Gallery = element) },
});

function gallery() {
  const photos = [null, { loading: 'lazy' }, { loading: 'lazy' }];
  const slides = photos.map((photo, index) => ({
    hidden: index !== 0,
    querySelector: () => (photo && photo.loading === 'lazy' ? photo : null),
  }));
  const thumbs = photos.map((photo, index) => ({
    pressed: String(index === 0),
    setAttribute(name, value) {
      if (name === 'aria-pressed') this.pressed = value;
    },
  }));
  const el = Object.assign(Object.create(Gallery.prototype), {
    querySelectorAll: (selector) => (selector === '[data-gallery-thumb]' ? thumbs : slides),
  });
  const on = (thumb) => ({ target: { closest: () => thumb } });
  return { el, photos, slides, thumbs, on };
}

test('pointing at a thumbnail loads its photo and no other, and shows nothing yet', () => {
  const { el, photos, slides, thumbs, on } = gallery();
  el.preload(on(thumbs[2]));
  assert.equal(photos[2].loading, 'eager');
  assert.equal(photos[1].loading, 'lazy');
  assert.deepEqual(
    slides.map((slide) => slide.hidden),
    [false, true, true],
  );
  // The colour sample has no photo, and off the thumbnails there is nothing to load.
  el.preload(on(thumbs[0]));
  el.preload(on(null));
  assert.equal(photos[1].loading, 'lazy');
});

test('pressing a thumbnail shows its slide alone', () => {
  const { el, slides, thumbs, on } = gallery();
  el.onClick(on(thumbs[1]));
  assert.deepEqual(
    slides.map((slide) => slide.hidden),
    [true, false, true],
  );
  assert.deepEqual(
    thumbs.map((thumb) => thumb.pressed),
    ['false', 'true', 'false'],
  );
});
