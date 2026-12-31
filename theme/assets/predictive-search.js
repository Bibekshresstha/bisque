/* Predictive search: fetches the predictive-search section as the shopper types and
   lets them move through results with the arrow keys (combobox pattern). */
import { defineElement } from '@theme/global';

class PredictiveSearch extends HTMLElement {
  connectedCallback() {
    if (this.dataset.enabled === 'false') return;
    this.input = this.querySelector('input[type="search"]');
    this.results = this.querySelector('[data-results]');
    this.status = this.querySelector('[data-status]');
    this.cache = new Map();
    this.input.addEventListener('input', () => this.onInput());
    this.input.addEventListener('keydown', (event) => this.onKeydown(event));
    this.closest('dialog')?.addEventListener('dialog:open', () => {
      requestAnimationFrame(() => this.input.focus());
    });
    if (this.closest('dialog')?.open) this.input.focus();
    if (this.input.value.trim()) this.onInput();
  }

  onInput() {
    clearTimeout(this.timer);
    const query = this.input.value.trim();
    if (!query) {
      this.render('');
      return;
    }
    this.timer = setTimeout(() => this.fetchResults(query), 180);
  }

  async fetchResults(query) {
    if (this.cache.has(query)) {
      this.render(this.cache.get(query));
      return;
    }
    this.controller?.abort();
    this.controller = new AbortController();
    const url = new URL(window.theme.routes.predictiveSearch, window.location.origin);
    url.searchParams.set('q', query);
    url.searchParams.set('section_id', 'predictive-search');
    url.searchParams.set('resources[type]', 'product,collection,article,page,query');
    url.searchParams.set('resources[limit]', '4');
    // Shopify matches only titles, types, variant titles and vendors by default; tags and body text
    // let a tasting note or a word in a journal post find its product, article or page too.
    url.searchParams.set('resources[options][fields]', 'title,product_type,variants.title,vendor,tag,body');
    try {
      const response = await fetch(url, { signal: this.controller.signal });
      if (!response.ok) return;
      const text = await response.text();
      const html = new DOMParser().parseFromString(text, 'text/html').querySelector('#shopify-section-predictive-search')?.innerHTML ?? '';
      this.cache.set(query, html);
      if (this.input.value.trim() === query) this.render(html);
    } catch {
      /* aborted by a newer query, offline, or cancelled by leaving the page: the last results stay */
    }
  }

  render(html) {
    this.results.innerHTML = html;
    this.activeIndex = -1;
    const open = Boolean(html);
    this.input.setAttribute('aria-expanded', String(open));
    this.input.removeAttribute('aria-activedescendant');
    const list = this.results.querySelector('[data-predictive-results]');
    if (list) list.setAttribute('role', 'listbox');
    if (this.status) {
      const count = Number(list?.dataset.count ?? 0);
      this.status.textContent = open ? `${count} ${count === 1 ? 'result' : 'results'}` : '';
    }
  }

  options() {
    return [...this.results.querySelectorAll('[role="option"]')];
  }

  onKeydown(event) {
    const options = this.options();
    if (!options.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.activeIndex = (this.activeIndex + step + options.length) % options.length;
      options.forEach((option, index) => option.setAttribute('aria-selected', String(index === this.activeIndex)));
      const active = options[this.activeIndex];
      this.input.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && this.activeIndex >= 0) {
      event.preventDefault();
      const active = options[this.activeIndex];
      const link = active.matches('a') ? active : active.querySelector('a');
      if (link) window.location.href = link.href;
    }
  }
}
defineElement('predictive-search', PredictiveSearch);
