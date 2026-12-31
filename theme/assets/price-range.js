/* <price-range>: two native range inputs stacked on one track. The price under each
   thumb follows it while it moves; the two merge into one label when they would touch.
   The filter applies when a thumb is let go (keyboard steps are debounced). */
import { defineElement } from '@theme/global';
import { STEPS, formatMoney, priceScale } from '@theme/price-scale';

/** Thumbs never get closer than this many steps, so both stay grabbable. */
const GAP = 8;

class PriceRange extends HTMLElement {
  connectedCallback() {
    this.scale = priceScale(0, Number(this.dataset.max || 0));
    this.format = this.dataset.moneyFormat || '${{amount}}';
    this.lo = this.querySelector('[data-thumb="lo"]');
    this.hi = this.querySelector('[data-thumb="hi"]');
    this.gte = this.querySelector('[data-field="gte"]');
    this.lte = this.querySelector('[data-field="lte"]');
    this.tags = {
      lo: this.querySelector('[data-tag="lo"]'),
      hi: this.querySelector('[data-tag="hi"]'),
      both: this.querySelector('[data-tag="both"]'),
    };
    const minValue = this.dataset.minValue ? Number(this.dataset.minValue) : null;
    const maxValue = this.dataset.maxValue ? Number(this.dataset.maxValue) : null;
    this.lo.max = this.hi.max = String(STEPS);
    this.lo.value = String(minValue === null ? 0 : this.scale.toPosition(minValue));
    this.hi.value = String(maxValue === null ? STEPS : this.scale.toPosition(maxValue));
    for (const input of [this.lo, this.hi, this.gte, this.lte]) input.disabled = false;

    this.addEventListener('input', (event) => this.onInput(event));
    this.addEventListener('change', (event) => this.onChange(event));
    this.resizeObserver = new ResizeObserver(() => this.paint());
    this.resizeObserver.observe(this);
    this.paint();
    this.setAttribute('data-ready', '');
  }

  disconnectedCallback() {
    this.resizeObserver?.disconnect();
    clearTimeout(this.timer);
  }

  onInput(event) {
    if (!event.target.matches('[data-thumb]')) return;
    event.stopPropagation();
    const lo = Number(this.lo.value);
    const hi = Number(this.hi.value);
    if (event.target === this.lo && lo > hi - GAP) this.lo.value = String(Math.max(0, hi - GAP));
    if (event.target === this.hi && hi < lo + GAP) this.hi.value = String(Math.min(STEPS, lo + GAP));
    this.paint();
  }

  onChange(event) {
    if (!event.target.matches('[data-thumb]')) return;
    // The form listens for one change, sent after the hidden fields are set.
    event.stopPropagation();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const lo = Number(this.lo.value);
      const hi = Number(this.hi.value);
      this.gte.value = lo <= 0 ? '' : (this.scale.toPrice(lo) / 100).toFixed(2);
      this.lte.value = hi >= STEPS ? '' : (this.scale.toPrice(hi) / 100).toFixed(2);
      this.gte.disabled = !this.gte.value;
      this.lte.disabled = !this.lte.value;
      this.gte.dispatchEvent(new Event('change', { bubbles: true }));
    }, 250);
  }

  paint() {
    const lo = Number(this.lo.value);
    const hi = Number(this.hi.value);
    const pLo = lo / STEPS;
    const pHi = hi / STEPS;
    const loPrice = formatMoney(this.scale.toPrice(lo), this.format);
    const hiPrice = formatMoney(this.scale.toPrice(hi), this.format);
    this.style.setProperty('--lo', pLo);
    this.style.setProperty('--hi', pHi);
    // Thumbs on the right half sit on top, so a thumb parked at the end can come back.
    this.lo.style.zIndex = pLo > 0.5 ? '3' : '2';
    this.hi.style.zIndex = pLo > 0.5 ? '2' : '3';
    this.lo.setAttribute('aria-valuetext', lo <= 0 ? `${loPrice}, the lowest price` : loPrice);
    this.hi.setAttribute('aria-valuetext', hi >= STEPS ? `${hiPrice}, the highest price` : hiPrice);
    this.tags.lo.textContent = loPrice;
    this.tags.hi.textContent = hiPrice;
    this.tags.both.textContent = `${loPrice} – ${hiPrice}`;
    this.place(this.tags.lo, pLo);
    this.place(this.tags.hi, pHi);
    this.place(this.tags.both, (pLo + pHi) / 2);
    // Merge when the two labels would touch.
    this.tags.both.hidden = true;
    this.tags.lo.style.visibility = this.tags.hi.style.visibility = '';
    const a = this.tags.lo.getBoundingClientRect();
    const b = this.tags.hi.getBoundingClientRect();
    const merged = a.right + 8 > b.left;
    this.tags.both.hidden = !merged;
    this.tags.lo.style.visibility = this.tags.hi.style.visibility = merged ? 'hidden' : '';
  }

  /** Anchor a label by its own position so it stays inside the track at both ends. */
  place(tag, p) {
    tag.style.left = `calc(var(--thumb) / 2 + (100% - var(--thumb)) * ${p})`;
    tag.style.transform = `translateX(${-p * 100}%)`;
    tag.style.setProperty('--tick', `${p * 100}%`);
  }
}
defineElement('price-range', PriceRange);
