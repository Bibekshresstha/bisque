/* Cart lines (drawer and cart page): quantity steppers, remove links and the gift note.
   Loaded when the cart first becomes visible. */
import { cart, defineElement, toast } from '@theme/global';

const root = (window.theme?.routes?.root || '/').replace(/\/?$/, '/');

class CartItems extends HTMLElement {
  connectedCallback() {
    this.addEventListener('click', (event) => {
      const step = event.target.closest('[data-step]');
      if (step) {
        const input = step.parentElement.querySelector('input');
        const next = Math.max(0, Number(input.value) + Number(step.dataset.step));
        input.value = String(next);
        this.queue(input);
        return;
      }
      const remove = event.target.closest('[data-remove-line]');
      if (remove) {
        event.preventDefault();
        this.update(Number(remove.dataset.removeLine), 0);
      }
    });
    this.addEventListener('change', (event) => {
      if (event.target.matches('[data-line-quantity]')) this.queue(event.target);
    });
  }

  queue(input) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.update(Number(input.dataset.lineQuantity), Number(input.value)), 350);
  }

  async update(line, quantity) {
    this.setAttribute('aria-busy', 'true');
    try {
      await cart.change(line, quantity);
    } catch (error) {
      toast(error.message);
    } finally {
      this.removeAttribute('aria-busy');
    }
  }
}
defineElement('cart-items', CartItems);

class CartNote extends HTMLElement {
  connectedCallback() {
    const field = this.querySelector('textarea');
    field?.addEventListener('input', () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(async () => {
        await fetch(`${root}cart/update.js`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: field.value }),
        });
        const status = this.querySelector('[data-note-status]');
        if (status) status.textContent = status.dataset.saved;
      }, 600);
    });
  }
}
defineElement('cart-note', CartNote);

