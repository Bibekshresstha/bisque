/* Bisque global module: cart API helpers, the cart drawer, product forms, dialogs,
   lazy section modules and the in-view flag that pauses ambient motion off-screen.
   No libraries; every component is a custom element. */

const routes = (window.theme && window.theme.routes) || { root: '/', cart: '/cart' };
const strings = (window.theme && window.theme.strings) || {};
const root = routes.root.endsWith('/') ? routes.root : `${routes.root}/`;

export const prefersReducedMotion = () => !document.documentElement.classList.contains('motion');

// Safari ("Load failed") and Firefox (NetworkError) reject fetches and imports that a quick Back
// or a link cancels; those are not errors worth showing or logging. Firefox does it as soon as a
// link is followed, and pagehide only comes once the next page answers.
let leaving = false;
let departures = 0;
addEventListener('pagehide', () => {
  leaving = true;
  departures += 1;
});
addEventListener('pageshow', (event) => {
  leaving = false;
  if (event.persisted) retryModules();
});
export const isLeaving = () => leaving;

/* A network failure (a TypeError, which is also how import() fails) can come just before pagehide,
   so it waits a moment to see whether the page is leaving. Anything else is a real error at once. */
const LEAVE_GRACE_MS = 3000;

/** Resolves true when the page going away (or a cancelled request) caused the error. */
export function failedByLeaving(error) {
  if (error?.name === 'AbortError' || (leaving && (error instanceof TypeError || error?.name === 'SyntaxError'))) {
    return Promise.resolve(true);
  }
  if (!(error instanceof TypeError)) return Promise.resolve(false);
  const before = departures;
  return new Promise((resolve) => {
    const left = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      removeEventListener('pagehide', left);
      resolve(leaving || departures !== before);
    }, LEAVE_GRACE_MS);
    addEventListener('pagehide', left, { once: true });
  });
}

export function defineElement(name, constructor) {
  if (!customElements.get(name)) customElements.define(name, constructor);
}

/* ---------- Toast ---------- */
let toastTimer;
export function toast(message) {
  const node = document.querySelector('[data-toast]');
  if (!node) return;
  node.textContent = message;
  node.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('is-visible'), 3200);
}

/* ---------- Section Rendering API ---------- */

/** Section ids to re-render after a cart change: every [data-cart-section] on the page. */
export function cartSectionIds() {
  const ids = [...document.querySelectorAll('[data-cart-section]')].map((node) => node.dataset.cartSection);
  return [...new Set(ids.filter(Boolean))];
}

/** Where focus goes when the control that held it left with its line: the last line's Remove,
    else the empty cart's link, else the drawer's Close. Never the page body, behind the drawer. */
function cartFocusFallback(section) {
  const removes = section.querySelectorAll('[data-remove-line]');
  return removes[removes.length - 1] ?? section.querySelector('.cart-empty a[href]') ?? section.closest('dialog')?.querySelector('[data-close-dialog]');
}

/** Swaps fresh section HTML into the page, part by part ([data-cart-part]), keeping focus. Ids
    carry the line number, so focus on a removed line's control moves to the line taking its place. */
export function applySections(sections) {
  if (!sections) return;
  const focusedId = document.activeElement?.id;
  const focusedIn = document.activeElement?.closest?.('[data-cart-section]');
  for (const [id, html] of Object.entries(sections)) {
    if (!html) continue;
    const fresh = new DOMParser().parseFromString(html, 'text/html');
    for (const target of document.querySelectorAll(`[data-cart-section="${CSS.escape(id)}"]`)) {
      const parts = target.querySelectorAll('[data-cart-part]');
      if (parts.length === 0) {
        const source = fresh.querySelector(`[data-cart-section="${CSS.escape(id)}"]`);
        if (source) target.replaceChildren(...source.childNodes);
        continue;
      }
      for (const part of parts) {
        // Nested parts travel with their outer part.
        if (part.parentElement.closest('[data-cart-part]') && target.contains(part.parentElement.closest('[data-cart-part]'))) continue;
        const next = fresh.querySelector(`[data-cart-part="${CSS.escape(part.dataset.cartPart)}"]`);
        if (next) part.replaceWith(document.importNode(next, true));
        else part.remove();
      }
    }
  }
  // The lines now show the cart's own amounts: taps it has not answered yet are shown again.
  document.dispatchEvent(new CustomEvent('cart:rendered'));
  if (document.activeElement !== document.body) return;
  const back = (focusedId && document.getElementById(focusedId)) || (focusedIn?.isConnected && cartFocusFallback(focusedIn));
  back?.focus();
}

async function cartRequest(path, body, { quiet = false } = {}) {
  const sections = cartSectionIds();
  const response = await fetch(`${root}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...body, sections: sections.join(','), sections_url: window.location.pathname }),
  });
  const json = await response.json();
  if (!response.ok || json.status) {
    // Shopify says why in `description` (add.js) or `errors` (change.js); `message` is a heading.
    const reason = json.description || (typeof json.errors === 'string' && json.errors);
    throw new Error(reason || json.message || strings.cartError || 'Cart error');
  }
  // The cart has this amount now, as it answered it (less, when the stock is lower): the copy for
  // the next page drops it before the re-render, or showCarried would put the asked amount back.
  if (path === 'cart/change.js') forgetPendingCart({ updates: { [body.id]: body.quantity } });
  else if (body.updates) forgetPendingCart({ updates: body.updates });
  applySections(json.sections);
  if (!quiet) bumpCount();
  document.dispatchEvent(new CustomEvent('cart:updated', { detail: json }));
  return json;
}

export const cart = {
  add: (items) => cartRequest('cart/add.js', { items }),
  /** `id` is the line's key: a line number would point at another line once an earlier one is removed. */
  change: (id, quantity) => cartRequest('cart/change.js', { id, quantity }),
  update: (body) => cartRequest('cart/update.js', body),
  /** Re-renders the cart sections without changing anything (used by `cart:refresh`). */
  async refresh() {
    const sections = cartSectionIds();
    if (!sections.length) return;
    // No `Accept: application/json` here: with it Shopify answers a product, collection, page or
    // cart URL with that resource's JSON instead of the sections, so nothing would re-render.
    const response = await fetch(`${window.location.pathname}?sections=${sections.join(',')}`);
    if (response.ok) applySections(await response.json());
  },
};

function bumpCount() {
  const count = document.querySelector('.cart-count');
  if (!count) return;
  count.classList.remove('is-bumped');
  void count.offsetWidth;
  count.classList.add('is-bumped');
}

/* ---------- Cart changes still on their way when the last page closed ---------- */
// cart-items.js sends them with keepalive as the page goes and keeps a copy here. That request
// can reach the cart after this page has asked for its cart sections (on a busy host another
// server answers first), and the drawer would show the old amounts until the next change.
// Quantities are absolute, so sending them again is harmless: send them first, render from
// that answer, then forget them. Only for the next page: a copy older than this is stale.
// Taps made before cart-items.js runs go into the copy the moment they are made (leaving can
// skip the page's pagehide work), and come out of it once the cart has answered them.
const PENDING_CART = 'bisque:pending-cart';
const PENDING_FOR = 15000;

function readPendingCart() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PENDING_CART) || 'null');
    return saved && typeof saved === 'object' ? saved : null;
  } catch {
    return null; /* storage off or a broken copy */
  }
}

function writePendingCart(saved) {
  try {
    sessionStorage.setItem(PENDING_CART, JSON.stringify(saved));
  } catch {
    /* storage off (private mode): the keepalive request still goes */
  }
}

/** Keeps changes the cart has not confirmed for the next page (called at pagehide), with any
    still in the copy for other lines (carried from the last page, not answered yet). */
export function keepPendingCart(body) {
  const saved = readPendingCart();
  const fresh = saved && Date.now() - saved.at < PENDING_FOR ? saved : {};
  writePendingCart({ ...fresh, ...body, updates: { ...fresh.updates, ...body.updates }, at: Date.now() });
}

/** Shows the copy's amounts on their lines, with the prices and totals they make (theme.liquid). */
function showCarried() {
  window.theme?.showCarriedCart?.();
}

/** Adds one line's change to the copy as it is asked for, like the inline script in theme.liquid. */
function keepPendingLine(key, quantity) {
  let saved = readPendingCart();
  if (!saved || !(Date.now() - saved.at < PENDING_FOR)) saved = {};
  saved.updates = { ...saved.updates, [key]: quantity };
  saved.at = Date.now();
  writePendingCart(saved);
  showCarried();
}

/** A Check out post carries every amount on screen (and the note, when its form has it): the
    copy has nothing left for those lines once it goes, and the next page must not send it again. */
function forgetPostedCart(form) {
  const saved = readPendingCart();
  if (!saved) return;
  for (const field of form.elements) {
    if (field.name === 'updates[]' && field.dataset.lineKey) delete saved.updates?.[field.dataset.lineKey];
  }
  if (form.elements.namedItem('note')) delete saved.note;
  if (Object.keys(saved.updates ?? {}).length > 0 || 'note' in saved) writePendingCart(saved);
  else forgetPendingCart();
}

/**
 * Takes what the cart has answered out of the copy (all of it when `answered` is left out). A
 * newer amount asked for the same line since stays.
 */
export function forgetPendingCart(answered) {
  const saved = answered && readPendingCart();
  if (saved) {
    for (const [key, quantity] of Object.entries(answered.updates ?? {})) {
      if (saved.updates?.[key] === quantity) delete saved.updates[key];
    }
    if ('note' in answered && saved.note === answered.note) delete saved.note;
    if (Object.keys(saved.updates ?? {}).length > 0 || 'note' in saved) {
      writePendingCart(saved);
      return;
    }
  }
  try {
    sessionStorage.removeItem(PENDING_CART);
  } catch {
    /* storage off */
  }
}

async function restorePendingCart() {
  const saved = readPendingCart();
  if (!saved) return;
  const { at, updates, note } = saved;
  if (!(Date.now() - at < PENDING_FOR)) {
    forgetPendingCart();
    return;
  }
  const body = {};
  if (updates && typeof updates === 'object' && Object.keys(updates).length) body.updates = { ...updates };
  if (typeof note === 'string') body.note = note;
  // Taps made on this page before this module ran go through the cart queue instead (in order),
  // and stay in the copy until the cart has answered them.
  for (const [key] of window.earlyCartTaps || []) delete body.updates?.[key];
  if (body.updates && Object.keys(body.updates).length === 0) delete body.updates;
  if (Object.keys(body).length === 0) return;
  // Quantities go line by line through change.js: Shopify's update.js does not look at the stock,
  // so the leaving page's update.js beacon can leave a line over it, and change.js cuts it back.
  let refused = false;
  try {
    for (const [id, quantity] of Object.entries(body.updates ?? {})) {
      try {
        await cartRequest('cart/change.js', { id, quantity }, { quiet: true });
      } catch (error) {
        if (error instanceof TypeError) throw error;
        forgetPendingCart({ updates: { [id]: quantity } }); // the cart's amount wins (cart.refresh below)
        refused = true;
      }
    }
    if ('note' in body) await cartRequest('cart/update.js', { note: body.note }, { quiet: true });
    forgetPendingCart(body);
  } catch (error) {
    // A request that never got an answer leaves the copy for the next page.
    if (!(error instanceof TypeError)) {
      forgetPendingCart(body);
      refused = true;
    }
  }
  // The cart answered and refused (a line gone in another tab, less stock): its state wins.
  if (refused) await cart.refresh().catch(() => {});
}
// After a re-render, the lines show the cart's amounts: changes in the copy it has not answered
// yet (a line restorePendingCart has not reached, a tap it has not answered) are shown again.
// Before showEarly and cart-items.js's showWanted, which hold newer taps made on this page.
document.addEventListener('cart:rendered', showCarried);
let restored = false;
/** Settles once the changes carried from the last page have been sent and answered (or failed):
    cart-items.js queues its own changes after them, so an older amount never lands last. */
export const restoring = restorePendingCart()
  .catch(() => {})
  .then(() => {
    restored = true;
  });

// Public hook: apps (and the demo runner) dispatch this after changing the cart themselves.
// It runs on load, so a quick Back can cancel it: the cart simply stays as rendered. It waits for
// any change carried over from the last page, so an older answer never paints over a newer one.
document.addEventListener('cart:refresh', () => {
  restoring.then(() => cart.refresh()).catch(() => {});
});

/* ---------- Cart line taps before cart-items.js has run ---------- */
// The lines' steppers load when the cart first shows. A tap on +, - or Remove (or a typed amount)
// in the moment before they run used to do nothing: show it at once and keep it here, and
// cart-items.js sends what was kept as it starts. It also goes into the copy for the next page
// at once, and leaving first sends it the way cart-items.js does (keepalive).
const earlyCart = new Map(); // line key → quantity

/** The changes asked for before cart-items.js ran (each only once). */
export function takeEarlyCart() {
  const changes = new Map(earlyCart);
  earlyCart.clear();
  return changes;
}

function keepEarlyLine(key, quantity) {
  earlyCart.set(key, quantity);
  keepPendingLine(key, quantity);
}

/** Shows the kept taps on their lines: a Check out post carries the amounts on screen. */
function showEarly() {
  for (const [key, quantity] of earlyCart) {
    for (const input of document.querySelectorAll(`cart-items input[data-line-key="${CSS.escape(key)}"]`)) {
      input.value = String(quantity);
      if (quantity === 0) input.closest('.cart-line')?.classList.add('is-removing');
    }
  }
}
document.addEventListener('cart:rendered', showEarly);

// Check out: the post carries every amount on screen, the kept taps included, so once it goes
// nothing is left to send as the page closes or to carry over to the next one. A tap here made
// while a change carried from the last page is still on its way waits for the cart to answer that
// change first (HOLD_FOR at most, as cart-items.js waits for its own), so the older amount cannot
// land after the post. cart-items.js holds its own Check out when it has changes waiting.
const HOLD_FOR = 3000;
let holdingEarly = false;
let passingEarly = false;
document.addEventListener('submit', (event) => {
  const form = event.target;
  if (event.defaultPrevented || !form.closest?.('cart-items')) return;
  if (holdingEarly) {
    event.preventDefault(); // a second tap while the first waits
    return;
  }
  if (!passingEarly && !restored && earlyCart.size > 0) {
    event.preventDefault();
    holdingEarly = true;
    const { id } = form;
    const name = event.submitter?.name;
    Promise.race([restoring, new Promise((resolve) => setTimeout(resolve, HOLD_FOR))]).then(() => {
      holdingEarly = false;
      const again = document.getElementById(id); // the answer re-renders the part holding the form
      if (!(again instanceof HTMLFormElement)) return;
      const submitter = name ? again.querySelector(`[type="submit"][name="${CSS.escape(name)}"]`) : null;
      passingEarly = true;
      try {
        if (again.requestSubmit) again.requestSubmit(submitter);
        else {
          if (name) again.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value: '' }));
          showCarried();
          showEarly();
          earlyCart.clear();
          forgetPostedCart(again);
          again.submit();
        }
      } finally {
        passingEarly = false;
      }
    });
    return;
  }
  showCarried();
  showEarly();
  earlyCart.clear();
  forgetPostedCart(form);
});

function keepEarly(event) {
  if (customElements.get('cart-items')) return;
  const host = event.target.closest?.('cart-items');
  if (!host) return;
  if (event.type === 'change') {
    const input = event.target.closest('input[data-line-key]');
    const quantity = Math.floor(Number(input?.value));
    if (!input || !Number.isFinite(quantity) || quantity < 0) return;
    keepEarlyLine(input.dataset.lineKey, quantity);
  } else {
    const control = event.target.closest('[data-step], [data-remove-line]');
    if (!control) return;
    event.preventDefault();
    if (control.dataset.removeLine) {
      keepEarlyLine(control.dataset.removeLine, 0);
      showEarly();
    } else {
      const input = control.parentElement.querySelector('input[data-line-key]');
      if (!input) return;
      const quantity = Math.min(Number(input.max) || 99, Math.max(0, Number(input.value) + Number(control.dataset.step)));
      input.value = String(quantity);
      keepEarlyLine(input.dataset.lineKey, quantity);
    }
  }
  load(host.dataset.module);
}
document.addEventListener('click', keepEarly, true);
document.addEventListener('change', keepEarly, true);

addEventListener('pagehide', () => {
  if (earlyCart.size === 0) return;
  const body = { updates: Object.fromEntries(earlyCart) };
  for (const [key, quantity] of earlyCart) keepPendingLine(key, quantity); // fresh for the next page
  try {
    fetch(`${root}cart/update.js`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch {
    /* keepalive unsupported: the copy is still there for the next page */
  }
});

/* ---------- Dialogs: menu drawer, cart drawer, search ---------- */

export function openDialog(dialog, opener) {
  if (!dialog || dialog.open) return;
  // Its modules (the cart lines' steppers) start now, not when the observer next reports.
  for (const node of dialog.querySelectorAll('[data-module]')) load(node.dataset.module);
  dialog.showModal();
  dialog._opener = opener || document.activeElement;
  document.documentElement.style.overflow = 'hidden';
  dialog.dispatchEvent(new CustomEvent('dialog:open', { bubbles: true }));
}

export function closeDialog(dialog) {
  if (!dialog || !dialog.open) return;
  dialog.close();
}

document.addEventListener('click', (event) => {
  const opener = event.target.closest('[data-open-dialog]');
  if (opener) {
    const dialog = document.getElementById(opener.dataset.openDialog);
    if (dialog) {
      event.preventDefault();
      openDialog(dialog, opener);
    }
    return;
  }
  const closer = event.target.closest('[data-close-dialog]');
  if (closer) {
    closeDialog(closer.closest('dialog'));
    return;
  }
  // A click on the backdrop lands on the dialog element itself.
  if (event.target instanceof HTMLDialogElement && event.target.open) closeDialog(event.target);
});

document.addEventListener(
  'close',
  (event) => {
    if (!(event.target instanceof HTMLDialogElement)) return;
    document.documentElement.style.overflow = '';
    const opener = event.target._opener;
    if (opener && opener.isConnected) opener.focus();
  },
  true,
);

/* ---------- Product form (product page, quick add, tasting flights) ---------- */

class ProductForm extends HTMLElement {
  connectedCallback() {
    this.form = this.querySelector('form');
    this.button = this.querySelector('[type="submit"]');
    this.form?.addEventListener('submit', (event) => this.onSubmit(event));
  }

  async onSubmit(event) {
    event.preventDefault();
    if (this.button?.getAttribute('aria-disabled') === 'true') return;
    const data = new FormData(this.form);
    const properties = {};
    for (const [key, value] of data.entries()) {
      const match = /^properties\[(.+)\]$/.exec(key);
      if (match && value) properties[match[1]] = value;
    }
    const item = { id: data.get('id'), quantity: Number(data.get('quantity') || 1), properties };
    // The drawer opens with the answer: fetch its steppers while the cart is still adding.
    if (window.theme.cartType === 'drawer') load(document.querySelector('#CartDrawer [data-module]')?.dataset.module);
    this.setBusy(true);
    try {
      await cart.add([item]);
      this.afterAdd();
    } catch (error) {
      if (leaving) return;
      toast(error.message);
      // Past the stock Shopify still adds what it can before it says no: show the cart it kept.
      if (!(error instanceof TypeError)) cart.refresh().catch(() => {});
    } finally {
      this.setBusy(false);
    }
  }

  afterAdd() {
    const drawer = document.getElementById('CartDrawer');
    if (window.theme.cartType === 'drawer' && drawer) {
      openDialog(drawer, this.button);
    } else if (window.theme.cartType === 'page') {
      window.location.href = routes.cart;
    } else {
      toast(strings.added || 'Added to cart');
    }
  }

  setBusy(busy) {
    if (!this.button) return;
    this.button.setAttribute('aria-busy', String(busy));
    this.button.disabled = busy;
  }
}
defineElement('product-form', ProductForm);

/* ---------- Lazy section modules ---------- */

const loaded = new Set();
const cutOff = new Set(); // modules the page's departure interrupted
function load(url) {
  if (!url || loaded.has(url)) return;
  loaded.add(url);
  import(url).catch(async (error) => {
    loaded.delete(url); // a later trigger can try again (browsers fetch a failed module afresh)
    if (await failedByLeaving(error)) cutOff.add(url);
    else console.error(error);
  });
}

/** Back from the back-forward cache: load what leaving cut off, so its section works again. */
function retryModules() {
  for (const url of cutOff) {
    cutOff.delete(url);
    load(url);
  }
}

const lazyObserver =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            lazyObserver.unobserve(entry.target);
            load(entry.target.dataset.module);
          }
        },
        { rootMargin: '400px 0px' },
      )
    : null;

/* Scenes (the wheel, the kiln) only run while its section is on screen. */
const viewObserver =
  'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          entry.target.toggleAttribute('data-inview', entry.isIntersecting);
          if (entry.isIntersecting) entry.target.setAttribute('data-seen', '');
        }
      })
    : null;

function scan(scope = document) {
  for (const node of scope.querySelectorAll('[data-module]')) {
    if (lazyObserver && node.dataset.moduleEager === undefined) lazyObserver.observe(node);
    else load(node.dataset.module);
  }
  for (const node of scope.querySelectorAll('[data-ambient]')) {
    if (viewObserver) viewObserver.observe(node);
    else node.setAttribute('data-inview', ''), node.setAttribute('data-seen', '');
  }
}
scan();

// Modules can also be pulled in early on intent (hover, focus or touch).
document.addEventListener(
  'pointerover',
  (event) => {
    const node = event.target.closest?.('[data-module-intent]');
    if (node) load(node.dataset.moduleIntent);
  },
  { passive: true },
);
document.addEventListener('focusin', (event) => {
  const node = event.target.closest?.('[data-module-intent]');
  if (node) load(node.dataset.moduleIntent);
});

// Theme editor: sections re-render in place.
document.addEventListener('shopify:section:load', (event) => scan(event.target));

/* Cart taps made before this module ran, caught by the inline script in theme.liquid: from now on
   keepEarly and cart-items.js answer, and these join the taps cart-items.js takes as it starts.
   Last in the module, so load() and everything it uses are ready. */
const inlineCartTaps = window.earlyCartTaps || [];
inlineCartTaps.off = true;
for (const [key, quantity] of inlineCartTaps) {
  earlyCart.set(key, quantity);
  const input = document.querySelector(`cart-items input[data-line-key="${CSS.escape(key)}"]`);
  load(input?.closest('cart-items[data-module]')?.dataset.module);
}
window.earlyCartTaps = []; // handed over
