/* The colour page's gallery (snippets/colour-gallery-well.liquid): pressing a
   thumbnail shows its slide in the well. Slides and thumbnails are in the same
   order, the colour sample first. */
if (!customElements.get('colour-gallery')) {
  customElements.define(
    'colour-gallery',
    class ColourGallery extends HTMLElement {
      connectedCallback() {
        this.addEventListener('click', this.onClick);
      }

      disconnectedCallback() {
        this.removeEventListener('click', this.onClick);
      }

      onClick(event) {
        const pressed = event.target.closest('[data-gallery-thumb]');
        if (!pressed) return;
        const thumbs = Array.from(this.querySelectorAll('[data-gallery-thumb]'));
        const chosen = thumbs.indexOf(pressed);
        thumbs.forEach((thumb, index) => thumb.setAttribute('aria-pressed', String(index === chosen)));
        this.querySelectorAll('[data-gallery-slide]').forEach((slide, index) => {
          slide.hidden = index !== chosen;
        });
      }
    },
  );
}
