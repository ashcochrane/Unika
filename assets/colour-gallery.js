/* The colour page's gallery (snippets/colour-gallery-well.liquid): pressing a
   thumbnail shows its slide in the well. Slides and thumbnails are in the same
   order, the colour sample first. A photo starts loading when its thumbnail is
   pointed at or focused, so the well is not empty after the press. */
if (!customElements.get('colour-gallery')) {
  customElements.define(
    'colour-gallery',
    class ColourGallery extends HTMLElement {
      connectedCallback() {
        this.addEventListener('click', this.onClick);
        this.addEventListener('pointerover', this.preload);
        this.addEventListener('focusin', this.preload);
      }

      disconnectedCallback() {
        this.removeEventListener('click', this.onClick);
        this.removeEventListener('pointerover', this.preload);
        this.removeEventListener('focusin', this.preload);
      }

      preload(event) {
        const thumb = event.target.closest('[data-gallery-thumb]');
        if (!thumb) return;
        const index = Array.from(this.querySelectorAll('[data-gallery-thumb]')).indexOf(thumb);
        const photo = this.querySelectorAll('[data-gallery-slide]')[index]?.querySelector('img[loading="lazy"]');
        if (photo) photo.loading = 'eager';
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
