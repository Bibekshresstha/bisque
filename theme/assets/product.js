/* Product page: the variant picker (glaze tiles, sizes, class dates), the plates and the
   turnable 3D model, the quantity stepper, the sticky add bar and the recently-viewed record.
   Everything here improves a page that already works: without JS the radios (or a plain
   select for multi-option pieces) still submit the right variant. */
import { defineElement, prefersReducedMotion } from '@theme/global';

const strings = (window.theme && window.theme.strings) || {};

/** The variant whose option values match the chosen ones, if that combination exists. */
export function findVariant(variants, chosen) {
  return variants.find((candidate) => [...chosen].every(([position, value]) => candidate.options[position - 1] === value)) || null;
}

class VariantPicker extends HTMLElement {
  connectedCallback() {
    this.variants = JSON.parse(this.querySelector('[data-variants]')?.textContent || '[]');
    this.scope = this.closest('.shopify-section') || document;
    // The hidden id input is disabled in the markup so a no-JS visit only sends the select's id.
    this.scope.querySelector('[data-variant-id]')?.removeAttribute('disabled');
    this.addEventListener('change', () => this.onChange());
  }

  selectedOptions() {
    const positions = new Map();
    for (const input of this.querySelectorAll('input[type="radio"]:checked')) {
      positions.set(Number(input.dataset.optionPosition), input.dataset.optionValue ?? input.value);
    }
    return positions;
  }

  onChange() {
    const chosen = this.selectedOptions();
    const variant = findVariant(this.variants, chosen);
    for (const [position, value] of chosen) {
      const current = this.querySelector(`[data-option-current="${position}"]`);
      if (current) current.textContent = value;
    }
    this.updateButtons(variant);
    if (!variant) return;
    const scope = this.scope;
    const idInput = scope.querySelector('[data-variant-id]');
    if (idInput) idInput.value = variant.id;
    this.updatePrice(variant);
    // The sticky bar names the glaze or date it adds (it can be the only buy button in view).
    const stickyVariant = scope.querySelector('[data-sticky-variant]');
    if (stickyVariant && variant.title) stickyVariant.textContent = `, ${variant.title}`;
    const note = scope.querySelector('[data-glaze-note]');
    if (note && typeof variant.note === 'string') note.textContent = variant.note;
    const stock = scope.querySelector('[data-stock]');
    if (stock && typeof variant.stock === 'string') stock.textContent = variant.stock;
    for (const key of ['height', 'width']) {
      const cell = scope.querySelector(`[data-spec="${key}"]`);
      if (cell && variant[key]) cell.textContent = variant[key].replace(/ /g, ' ');
    }
    const drawing = scope.querySelector(`[data-drawing-for="${variant.id}"]`);
    const slot = scope.querySelector('[data-drawing-slot]');
    if (drawing && slot) slot.replaceChildren(drawing.content.cloneNode(true));

    // On the product page the URL follows the variant; a featured product elsewhere leaves it alone.
    if (this.dataset.updateUrl !== 'false') {
      const url = new URL(window.location.href);
      url.searchParams.set('variant', variant.id);
      window.history.replaceState(window.history.state, '', url);
    }
    scope.dispatchEvent(new CustomEvent('variant:change', { bubbles: true, detail: { variant } }));
  }

  updateButtons(variant) {
    const scope = this.scope;
    const addButton = scope.querySelector('[data-add-button]');
    const addLabel = scope.querySelector('[data-add-label]');
    const stickyButton = scope.querySelector('[data-sticky-button]');
    for (const button of [addButton, stickyButton]) {
      if (!button) continue;
      if (variant && variant.available) button.removeAttribute('aria-disabled');
      else button.setAttribute('aria-disabled', 'true');
    }
    if (!addLabel) return;
    if (!variant) addLabel.textContent = strings.unavailable || '';
    else if (variant.available) addLabel.textContent = addButton?.dataset.labelAvailable || strings.addToCart;
    else addLabel.textContent = addButton?.dataset.labelSold || strings.soldOut;
  }

  updatePrice(variant) {
    for (const price of this.scope.querySelectorAll('[data-product-price] [data-price], [data-sticky-price] [data-price]')) {
      const now = document.createElement('span');
      now.textContent = variant.price;
      price.replaceChildren(now);
      if (variant.compare) {
        const was = document.createElement('s');
        was.textContent = variant.compare;
        price.append(' ', was);
      }
    }
  }
}
defineElement('variant-picker', VariantPicker);

/* ---------- Plates and the 3D model ---------- */

function currentGlaze(scope) {
  const picker = scope.querySelector('variant-picker');
  if (!picker?.variants) return null;
  return findVariant(picker.variants, picker.selectedOptions())?.glaze || null;
}

/** Shows the glaze on the model when the GLB has a material variant of that name. Before the
    model has loaded its variants are unknown, so the name waits on the variant-name attribute. */
function applyGlaze(viewer, glaze) {
  if (!viewer || !glaze) return;
  if (!viewer.loaded) {
    viewer.setAttribute('variant-name', glaze);
    return;
  }
  const names = viewer.availableVariants || [];
  if (names.includes(glaze)) viewer.variantName = glaze;
}

/** Shopify's model viewer draws with WebGL 2 (the three.js inside it has no WebGL 1 path). Without
    it the viewer opens as an empty tile and logs "Error creating WebGL context", so the photo stays
    and a short note says why. Asked once, only on pages with a model; the probe context is let go. */
let drawsWebGL;
function canDraw3D() {
  if (drawsWebGL === undefined) {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      drawsWebGL = Boolean(gl);
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      drawsWebGL = false;
    }
  }
  return drawsWebGL;
}

/** The URL a model poster uses: Shopify prints the 960 px picture (image_size 1024x), so take the
    first srcset candidate that wide, else the widest. */
function posterUrl(image) {
  const candidates = (image.getAttribute('srcset') || '')
    .split(',')
    .map((entry) => entry.trim().split(/\s+/))
    .filter(([url]) => url)
    .map(([url, width]) => ({ url, width: Number.parseInt(width, 10) || 0 }))
    .sort((a, b) => a.width - b.width);
  return (candidates.find((candidate) => candidate.width >= 960) || candidates.at(-1))?.url || image.getAttribute('src');
}

/** The model's plate and its poster show the glaze the shopper picked. The poster is what the viewer
    paints until the model has loaded, so a Celadon poster would flash before an Ash pot. */
function glazeModelPlates(scope, photo) {
  const poster = posterUrl(photo);
  for (const plate of scope.querySelectorAll('.product__plate-item--model .product__plate')) {
    const image = plate.querySelector(':scope > img');
    if (image && image !== photo) {
      for (const name of ['srcset', 'src', 'width', 'height', 'alt']) {
        const value = photo.getAttribute(name);
        if (value !== null) image.setAttribute(name, value);
      }
    }
    if (!poster) continue;
    plate.querySelector('[data-model-template]')?.content.querySelector('model-viewer')?.setAttribute('poster', poster);
    plate.querySelector(':scope > model-viewer')?.setAttribute('poster', poster);
  }
}

/** The photo of the glaze that is picked, else the first photo, in a section's plates. */
function currentPhoto(scope) {
  const picker = scope.querySelector('variant-picker');
  const media = picker?.variants && findVariant(picker.variants, picker.selectedOptions())?.media;
  const list = scope.querySelector('[data-gallery-list]');
  const item = (media && list?.querySelector(`[data-media-id="${media}"]`)) || list?.querySelector('.product__plate-item:not(.product__plate-item--model)');
  return item?.querySelector('.product__plate > img') || null;
}

/** Whether focus on an element came from the keyboard (older browsers without :focus-visible say no). */
function keyboardFocused(element) {
  try {
    return Boolean(element?.matches(':focus-visible'));
  } catch {
    return false;
  }
}

/**
 * Resolves once the page has stopped scrolling, or after `quiet` ms when nothing scrolls.
 * The first frame of a 3D model can hold the main thread for a second or more on a slow phone
 * or a computer without a graphics chip; started mid-scroll, it freezes the scroll half-way.
 */
function afterScroll(quiet = 120, cap = 1500) {
  return new Promise((resolve) => {
    let timer;
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(done, quiet);
    };
    const limit = setTimeout(done, cap);
    function done() {
      clearTimeout(timer);
      clearTimeout(limit);
      removeEventListener('scroll', settle, true);
      resolve();
    }
    // Captured, so the plate strip's own scrolling counts too. (No scrollend: the page and the
    // strip can scroll at once, and the first to stop would end the wait early.)
    addEventListener('scroll', settle, { capture: true, passive: true });
    settle();
  });
}

const openingPlates = new WeakSet();

/**
 * Keeps keyboard focus on the plate while its model loads, so a shopper who pressed "Turn it in 3D"
 * is not dropped back to the top of the page when the button goes. The plate is focusable only
 * until focus leaves it.
 */
function holdFocus(plate) {
  plate.tabIndex = -1;
  plate.focus({ preventScroll: true });
  plate.addEventListener('blur', () => plate.removeAttribute('tabindex'), { once: true });
}

/**
 * Moves focus to the model: model-viewer's own canvas (arrow keys turn it), else the viewer's first
 * control, else the plate itself.
 */
function focusModel(plate, viewer) {
  const targets = [viewer.shadowRoot?.querySelector('.userInput'), ...plate.querySelectorAll('button:not([hidden])')];
  for (const target of targets) {
    target?.focus({ preventScroll: true });
    if (plate.contains(document.activeElement) && document.activeElement !== plate) return;
  }
  if (!plate.contains(document.activeElement)) holdFocus(plate);
}

/** `trigger` is the button the shopper pressed; it goes away once the model opens. */
async function openModel(button, trigger = button) {
  const plate = button.closest('.product__plate');
  const template = plate?.querySelector('[data-model-template]');
  if (!plate || !template || plate.classList.contains('is-live') || openingPlates.has(plate)) return;
  openingPlates.add(plate);
  if (document.activeElement === trigger) holdFocus(plate);
  const scope = plate.closest('.shopify-section') || document;
  // The plate fits the screen; bring all of it into view (no jump when it already is), and
  // start the model only once it is there. The photo stays until the viewer takes its place.
  plate.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  await afterScroll();
  openingPlates.delete(plate);
  // The viewer is set up before it joins the page, so it loads once, already in the chosen glaze.
  const fragment = template.content.cloneNode(true);
  const viewer = fragment.querySelector('model-viewer');
  if (!viewer) return;
  viewer.setAttribute('reveal', 'auto');
  viewer.setAttribute('loading', 'eager');
  if (prefersReducedMotion()) viewer.removeAttribute('auto-rotate');
  applyGlaze(viewer, currentGlaze(scope));
  viewer.addEventListener('load', () => applyGlaze(viewer, currentGlaze(scope)), { once: true });
  // Focus moves on to the model only if it is still on the plate (not if the shopper moved on).
  viewer.addEventListener('poster-dismissed', () => document.activeElement === plate && focusModel(plate, viewer), { once: true });
  // The viewer's own focus line is a faint 1 px line inside it that the page can't style, and the
  // viewer itself never matches :focus-visible. So the plate wears the theme's ring while the
  // model has focus that came from the keyboard, and none after a click or a tap.
  viewer.addEventListener('focusin', () => plate.classList.toggle('is-focus-visible', keyboardFocused(viewer.shadowRoot?.activeElement)));
  viewer.addEventListener('focusout', () => plate.classList.remove('is-focus-visible'));
  plate.append(fragment);
  plate.classList.add('is-live');
  button.hidden = true;
  window.Shopify.loadFeatures([
    {
      name: 'model-viewer-ui',
      version: '1.0',
      onLoad(error) {
        if (error) return;
        // Shopify's viewer UI moves the viewer into its own box, which drops the focus on it.
        const focused = plate.contains(document.activeElement);
        plate.modelViewerUI = new window.Shopify.ModelViewerUI(viewer);
        if (focused && !plate.contains(document.activeElement)) focusModel(plate, viewer);
      },
    },
  ]);
}

/** A featured product shows one plate: "Turn it" brings the model to the front, then opens it. */
function openLeadModel(button) {
  const list = button.closest('.product__lead')?.querySelector('[data-gallery-list]');
  const item = list?.querySelector(`[data-media-id="${button.dataset.modelLead}"]`);
  const open = item?.querySelector('[data-model-open]');
  if (!open) return;
  list.prepend(item);
  openModel(open, button);
  button.hidden = true;
}

function setupMedia() {
  const canLoad = typeof window.Shopify?.loadFeatures === 'function';
  const buttons = document.querySelectorAll('[data-model-open], [data-model-lead]');
  if (canLoad && buttons.length > 0) {
    const draws = canDraw3D();
    for (const button of buttons) button.hidden = !draws;
    for (const note of document.querySelectorAll('[data-model-unavailable]')) note.hidden = draws;
    // Without 3D the model's plate is one more photo, so it shows the glaze that is picked and
    // says so; its alt named a 3D model that isn't there.
    if (!draws) {
      const scopes = new Set([...document.querySelectorAll('.product__plate-item--model')].map((item) => item.closest('.shopify-section') || document));
      for (const scope of scopes) {
        const photo = currentPhoto(scope);
        if (photo) glazeModelPlates(scope, photo);
        else {
          const title = scope.querySelector('.product__title')?.textContent.trim() || '';
          for (const image of scope.querySelectorAll('.product__plate-item--model .product__plate > img')) image.alt = title;
        }
      }
    }
  }
  document.addEventListener('click', (event) => {
    const lead = event.target.closest('[data-model-lead]');
    if (lead) return openLeadModel(lead);
    const button = event.target.closest('[data-model-open]');
    if (button) openModel(button);
  });

  // A new glaze brings its photo to the lead plate and repaints the model if it is open.
  // A model that is open on the lead plate stays there: the glaze shows on it instead.
  document.addEventListener('variant:change', (event) => {
    const { variant } = event.detail;
    const scope = event.target;
    const list = scope.querySelector('[data-gallery-list]');
    const item = variant.media && list?.querySelector(`[data-media-id="${variant.media}"]`);
    const leadIsLive = Boolean(list?.firstElementChild?.querySelector('.product__plate.is-live'));
    if (item && list.firstElementChild !== item && !leadIsLive) {
      const image = item.querySelector('img');
      if (image) image.loading = 'eager';
      list.prepend(item);
    }
    if (list && list.scrollLeft > 0) list.scrollTo({ left: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    const photo = item?.querySelector('img');
    if (photo) glazeModelPlates(scope, photo);
    for (const viewer of scope.querySelectorAll('model-viewer')) applyGlaze(viewer, variant.glaze);
  });

  // Augmented reality: Shopify shows the button only on devices that can place the model.
  // A page can hold a product section and a featured product, so every model list is added.
  const lists = [...document.querySelectorAll('[data-product-models]')];
  if (lists.length > 0 && canLoad) {
    const setup = () => {
      try {
        window.ShopifyXR.addModels(lists.flatMap((list) => JSON.parse(list.textContent)));
        window.ShopifyXR.setupXRElements();
      } catch {
        /* AR stays hidden; the 3D plate still works */
      }
    };
    window.Shopify.loadFeatures([
      {
        name: 'shopify-xr',
        version: '1.0',
        onLoad(error) {
          if (error) return;
          if (window.ShopifyXR) setup();
          else document.addEventListener('shopify_xr_initialized', setup, { once: true });
        },
      },
    ]);
  }
}
setupMedia();

/* The strip's previous / next buttons and its "2 of 5" (below 990 px; the stack above needs none). */
function setupPagers() {
  for (const pager of document.querySelectorAll('[data-gallery-pager]')) {
    const list = pager.closest('[data-gallery]')?.querySelector('[data-gallery-list]');
    const count = pager.querySelector('[data-gallery-count]');
    if (!list || !count || !('IntersectionObserver' in window)) continue;
    const items = () => [...list.children];
    let current = list.firstElementChild;
    const show = () => {
      const index = Math.max(0, items().indexOf(current));
      count.textContent = count.dataset.template.replace('[index]', String(index + 1));
    };
    // The plate most in view is the current one (the order changes when a glaze is picked).
    // While a button's scroll is under way the button's target stays current, so quick
    // presses count from where the last one was going, not from where the strip is passing.
    const seen = new Map();
    let steering = 0;
    const settle = () => {
      if (steering) return;
      let best = current;
      for (const [item, ratio] of seen) if (ratio > (seen.get(best) ?? 0)) best = item;
      current = best;
      show();
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target, entry.intersectionRatio);
        settle();
      },
      { root: list, threshold: [0, 0.5, 0.75, 1] },
    );
    for (const item of items()) observer.observe(item);
    const steered = () => {
      clearTimeout(steering);
      steering = 0;
      settle();
    };
    list.addEventListener('scrollend', steered);
    pager.addEventListener('click', (event) => {
      const step = event.target.closest('[data-gallery-step]');
      if (!step) return;
      const all = items();
      const next = all[(all.indexOf(current) + Number(step.dataset.galleryStep) + all.length) % all.length];
      current = next;
      show();
      clearTimeout(steering);
      steering = setTimeout(steered, 1000);
      list.scrollTo({ left: next.offsetLeft - all[0].offsetLeft, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });
    // A new glaze moves its photo to the front and the strip back to the start.
    // (That happens in the document's listener, after this one: count once it has.)
    pager.closest('.shopify-section')?.addEventListener('variant:change', () => {
      queueMicrotask(() => {
        current = list.firstElementChild;
        show();
      });
    });
    pager.hidden = false;
  }
}
setupPagers();

/* ---------- Quantity stepper ---------- */
document.addEventListener('click', (event) => {
  const step = event.target.closest('[data-qty-step]');
  if (!step) return;
  const input = step.parentElement.querySelector('input');
  input.value = String(Math.min(99, Math.max(1, Number(input.value || 1) + Number(step.dataset.qtyStep))));
});

class StickyAdd extends HTMLElement {
  connectedCallback() {
    const source = document.querySelector('[data-sticky-source]');
    if (!source || !('IntersectionObserver' in window)) return;
    this.hidden = false;
    this.inert = true;
    // Shown once the main buy buttons scroll above the screen, so the action stays in reach.
    // The root reaches far below the screen, so buttons below it count as "in view": the one
    // edge that matters is the top, and a jump from below the screen to above it still fires.
    // On a short screen (a phone held sideways) the buttons start below the first screen, so
    // the bar shows whenever they are out of view, above or below.
    this.short = window.matchMedia('(max-height: 500px)');
    this.watch = () => {
      this.observer?.disconnect();
      this.observer = new IntersectionObserver(
        ([entry]) => {
          const away = !entry.isIntersecting;
          this.classList.toggle('is-visible', away);
          this.inert = !away;
        },
        { rootMargin: this.short.matches ? '0px' : '0px 0px 100000px 0px' },
      );
      this.observer.observe(source);
    };
    this.short.addEventListener('change', this.watch);
    this.watch();
  }

  disconnectedCallback() {
    this.short?.removeEventListener('change', this.watch);
    this.observer?.disconnect();
  }
}
defineElement('sticky-add', StickyAdd);

// Remember this product for the recently viewed section (newest first, 8 kept).
try {
  const entry = JSON.parse(document.querySelector('[data-recently-viewed-entry]')?.textContent || 'null');
  if (entry) {
    const key = 'bisque:recently-viewed';
    const list = JSON.parse(localStorage.getItem(key) || '[]').filter((item) => item.handle !== entry.handle);
    list.unshift({ ...entry, at: Date.now() });
    localStorage.setItem(key, JSON.stringify(list.slice(0, 8)));
  }
} catch {
  /* storage can be unavailable (private mode); recently viewed simply stays empty */
}
