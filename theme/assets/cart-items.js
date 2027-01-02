/* Cart lines (drawer and cart page): quantity steppers, remove links and the gift note.
   Loaded when the cart first becomes visible.

   Changes name their line by its key, not its number: line numbers shift when an earlier line
   goes, so a debounced "+" on line 2 sent after "Remove" on line 1 would change the wrong pot.
   Every change goes through one queue, so no two requests overlap; anything still waiting is
   sent when the drawer closes and before the shopper follows a link or checks out (waiting a
   few seconds at most), and with keepalive when the page is left any other way (with a copy the
   next page sends again, in case the keepalive request lands after that page has read the cart).
   Check out also posts the amounts on screen, as Shopify's cart form does (updates[]). */
import { cart, defineElement, forgetPendingCart, isLeaving, keepPendingCart, restoring, takeEarlyCart, toast } from '@theme/global';

const root = (window.theme?.routes?.root || '/').replace(/\/?$/, '/');
const STEP_DELAY = 350;
const NOTE_DELAY = 600;
const HOLD_FOR = 3000; // the longest a link or Check out waits for the cart to answer

/** Line key → the quantity the shopper asked for, until the cart has confirmed it. */
const wanted = new Map();
/** Line key → the quantity already queued for it. */
const queued = new Map();
let note = null; // a gift note not yet saved
let timer;
let noteTimer;
// Changes carried from the last page go first (global.js sends them as it starts), so this page's
// newer amount for the same line always lands last. A cart that never answers them holds nothing
// here for longer than HOLD_FOR.
let queue = Promise.race([restoring, new Promise((resolve) => setTimeout(resolve, HOLD_FOR))]);
let running = 0;
let holding = false; // a Check out waiting for the cart to answer
let passing = false; // that Check out going on once it has

function setBusy() {
  for (const node of document.querySelectorAll('cart-items')) {
    if (running > 0) node.setAttribute('aria-busy', 'true');
    else node.removeAttribute('aria-busy');
  }
}

function enqueue(task) {
  running += 1;
  setBusy();
  queue = queue.then(task).finally(() => {
    running -= 1;
    setBusy();
  });
  return queue;
}

/* The cart's refusals (more than the stock, a line gone in another tab) show inside the drawer
   or the cart page: the toast sits under the open drawer. Any new change clears them. */
let shownFor = 0;

function clearErrors() {
  shownFor += 1;
  for (const slot of document.querySelectorAll('[data-line-error], [data-cart-error]')) slot.textContent = '';
}

function showError(key, message) {
  const inputs = document.querySelectorAll(`input[data-line-key="${CSS.escape(key)}"]`);
  let slots = [...inputs].map((input) => input.closest('.cart-line')?.querySelector('[data-line-error]')).filter(Boolean);
  if (slots.length === 0) slots = [...document.querySelectorAll('[data-cart-error]')];
  if (slots.length === 0) toast(message);
  for (const slot of slots) slot.textContent = message;
}

async function sendLine(key, quantity) {
  try {
    await cart.change(key, quantity);
  } catch (error) {
    // No answer: offline, or the browser cancelled the request because the page is going (a
    // reload does that before pagehide). Keep the change, so leaving still sends it.
    if (error instanceof TypeError) {
      if (!isLeaving()) toast(error.message);
      return;
    }
    // The cart refused: the line may already be gone (another tab), or the stock is lower. The
    // cart's own state wins: show it again, then say why under the line.
    if (wanted.get(key) === quantity) wanted.delete(key);
    forgetPendingCart({ updates: { [key]: quantity } });
    if (!isLeaving()) {
      const ticket = shownFor;
      await cart.refresh().catch(() => {});
      if (ticket === shownFor && !isLeaving()) showError(key, error.message);
    }
    return;
  } finally {
    if (queued.get(key) === quantity) queued.delete(key);
  }
  if (wanted.get(key) === quantity) wanted.delete(key);
  // A tap made before this script ran was also kept for the next page: the cart has it now.
  forgetPendingCart({ updates: { [key]: quantity } });
}

async function sendNote(value) {
  try {
    const response = await fetch(`${root}cart/update.js`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ note: value }),
    });
    if (!response.ok) return;
    if (note === value) note = null;
    for (const status of document.querySelectorAll('[data-note-status]')) status.textContent = status.dataset.saved;
  } catch {
    /* offline or leaving: the pagehide beacon or the next edit saves it */
  }
}

/** Sends every waiting change, in order; resolves once the cart has answered all of them. */
function flush() {
  clearTimeout(timer);
  clearTimeout(noteTimer);
  for (const [key, quantity] of wanted) {
    if (queued.get(key) === quantity) continue;
    queued.set(key, quantity);
    enqueue(() => sendLine(key, quantity));
  }
  if (note !== null) {
    const value = note;
    enqueue(() => sendNote(value));
  }
  return queue;
}

const hasWork = () => wanted.size > 0 || note !== null || running > 0;

/** Sends what is waiting; resolves once the cart has answered it, or after HOLD_FOR at most, so a
    cart that never answers cannot keep the shopper on the page. */
function settle() {
  return Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, HOLD_FOR))]);
}

/** Shows what the shopper has asked for on its lines: a re-render shows the cart's amounts. */
function showWanted() {
  for (const [key, quantity] of wanted) {
    for (const input of document.querySelectorAll(`input[data-line-key="${CSS.escape(key)}"]`)) input.value = String(quantity);
  }
}
document.addEventListener('cart:rendered', showWanted);

// A Check out post carries every amount on screen (and the note in its form): once it goes,
// nothing is left to send as the page closes, and a copy for the next page would only repeat it.
document.addEventListener('submit', (event) => {
  const form = event.target;
  if (event.defaultPrevented || !form.closest?.('cart-items')) return;
  showWanted();
  clearTimeout(timer);
  const carried = { updates: Object.fromEntries(wanted) };
  wanted.clear();
  if (note !== null && form.elements.namedItem('note')) {
    clearTimeout(noteTimer);
    carried.note = note;
    note = null;
  }
  forgetPendingCart(carried);
});

// Closing the drawer ends the edit: send it now, not after the pause, so a reload has nothing left.
document.addEventListener(
  'close',
  (event) => {
    if (event.target instanceof HTMLDialogElement && event.target.querySelector('cart-items') && hasWork()) flush();
  },
  true,
);

// Leaving another way (Back, a typed URL, closing the tab): one keepalive request carries it all,
// and the next page sends the same absolute amounts again.
addEventListener('pagehide', () => {
  if (wanted.size === 0 && note === null) return;
  clearTimeout(timer);
  clearTimeout(noteTimer);
  const body = { updates: Object.fromEntries(wanted) };
  if (note !== null) body.note = note;
  keepPendingCart(body);
  try {
    fetch(`${root}cart/update.js`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch {
    /* keepalive unsupported: nothing more can be done once the page is going */
  }
});

class CartItems extends HTMLElement {
  connectedCallback() {
    this.addEventListener('click', (event) => this.onClick(event));
    this.addEventListener('change', (event) => {
      const input = event.target.closest('input[data-line-key]');
      if (input) this.want(input.dataset.lineKey, input.value);
    });
    // Check out (drawer and page): send waiting changes first, so a refusal (less stock) shows in
    // the cart's answer, then submit as the shopper asked. The post itself carries the amounts,
    // so a cart that has not answered within HOLD_FOR is not waited for any longer. The answer
    // re-renders the part holding the form, so find it again by its id.
    this.addEventListener('submit', (event) => {
      if (passing) return;
      if (holding) {
        event.preventDefault(); // a second tap while the first waits
        return;
      }
      if (!hasWork()) return;
      event.preventDefault();
      holding = true;
      const { id } = event.target;
      const name = event.submitter?.name;
      settle().then(() => {
        holding = false;
        const form = document.getElementById(id);
        if (!(form instanceof HTMLFormElement)) {
          window.location.assign(`${root}${name === 'checkout' ? 'checkout' : 'cart'}`);
          return;
        }
        const submitter = name ? form.querySelector(`[type="submit"][name="${CSS.escape(name)}"]`) : null;
        passing = true;
        try {
          if (form.requestSubmit) form.requestSubmit(submitter);
          else {
            if (name) form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value: '' }));
            showWanted();
            form.submit();
          }
        } finally {
          passing = false;
        }
      });
    });
  }

  onClick(event) {
    const step = event.target.closest('[data-step]');
    if (step) {
      const input = step.parentElement.querySelector('input[data-line-key]');
      input.value = String(Math.min(Number(input.max) || 99, Math.max(0, Number(input.value) + Number(step.dataset.step))));
      this.want(input.dataset.lineKey, input.value);
      return;
    }
    const remove = event.target.closest('[data-remove-line]');
    if (remove) {
      event.preventDefault();
      clearErrors();
      wanted.set(remove.dataset.removeLine, 0);
      flush();
      return;
    }
    // View cart, a product title, any other link: follow it once the cart has the changes.
    const link = event.target.closest('a[href]');
    if (link && hasWork() && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && link.target !== '_blank') {
      event.preventDefault();
      settle().then(() => window.location.assign(link.href));
    }
  }

  want(key, value) {
    const quantity = Math.max(0, Math.floor(Number(value)));
    if (!key || !Number.isFinite(quantity)) return;
    clearErrors();
    wanted.set(key, quantity);
    clearTimeout(timer);
    timer = setTimeout(flush, STEP_DELAY);
  }
}
defineElement('cart-items', CartItems);

// Taps from before this script ran (global.js showed and kept them): send them now.
for (const [key, quantity] of takeEarlyCart()) wanted.set(key, quantity);
if (wanted.size > 0) flush();

class CartNote extends HTMLElement {
  connectedCallback() {
    const field = this.querySelector('textarea');
    field?.addEventListener('input', () => {
      note = field.value;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(flush, NOTE_DELAY);
    });
  }
}
defineElement('cart-note', CartNote);
