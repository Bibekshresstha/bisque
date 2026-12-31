/* <product-recommendations>: loads Shopify's recommendations for this product through the
   Section Rendering API when the section wasn't filled on the server. */
import { defineElement, isLeaving } from '@theme/global';

class ProductRecommendations extends HTMLElement {
  async connectedCallback() {
    if (this.hasAttribute('data-loaded') || !this.dataset.url) return;
    try {
      const response = await fetch(this.dataset.url);
      if (!response.ok) throw new Error(String(response.status));
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const fresh = html.querySelector('product-recommendations');
      if (fresh && fresh.innerHTML.trim()) this.innerHTML = fresh.innerHTML;
      else this.closest('.shopify-section')?.setAttribute('hidden', '');
    } catch {
      // Cancelled by a quick Back: keep the section, so a page restored from the back-forward cache isn't missing it.
      if (!isLeaving()) this.closest('.shopify-section')?.setAttribute('hidden', '');
    }
  }
}
defineElement('product-recommendations', ProductRecommendations);
