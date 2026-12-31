/**
 * What the runner adds around the theme, standing in for Shopify's own injections:
 * content_for_header (window.Shopify, Shopify.loadFeatures, image preloads, cart refresh)
 * and the demo bar that says this is a theme demo rendered outside Shopify.
 */

export const GITHUB_URL = 'https://github.com/Bibekshresstha/bisque';
export const ZIP_PATH = '/bisque-theme.zip';

type HeadOptions = { preloads: string[]; shopName: string; currency: string; cartPage: boolean };

/**
 * Pages are CDN-cached without the visitor's cart. When the cart cookie holds items,
 * this asks the theme to refresh its cart UI through the theme's public `cart:refresh`
 * event (the same hook apps use after changing the cart).
 */
const CART_REFRESH = `(function(){try{var m=document.cookie.match(/(?:^|; )cart=([^;]+)/);if(!m)return;var b=m[1].replace(/-/g,'+').replace(/_/g,'/');var c=JSON.parse(atob(b));if(!c||!c.i||!c.i.length)return;var go=function(){document.dispatchEvent(new CustomEvent('cart:refresh'))};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',go);else go()}catch(e){}})();`;

/**
 * Shopify.loadFeatures stand-in: 'model-viewer-ui' loads the same model-viewer build
 * Shopify serves, from /vendor; other features (shopify-xr) report that they are not
 * available, so the theme keeps its AR button hidden, as it does on desktop.
 */
const LOAD_FEATURES = `(function(){var S=window.Shopify;S.ModelViewerUI=function(el){this.element=el};S.ModelViewerUI.prototype.play=function(){};S.ModelViewerUI.prototype.pause=function(){};S.loadFeatures=function(list){list.forEach(function(f){var cb=f.onLoad||function(){};if(f.name!=='model-viewer-ui'){cb(new Error(f.name+' is not available in the demo'));return}if(window.customElements.get('model-viewer')){cb();return}var s=document.createElement('script');s.type='module';s.src='/vendor/model-viewer.min.js';s.onload=function(){cb()};s.onerror=function(){cb(new Error('model-viewer failed to load'))};document.head.appendChild(s)})}})();`;

const BAR_CSS = `.bisque-demo{position:relative;z-index:60;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:.25rem .9rem;min-height:2rem;padding:.35rem 1rem;background:#2a211c;color:#efeae1;font:500 .8125rem/1.35 "Alegreya Sans",system-ui,sans-serif;letter-spacing:.01em;text-align:center}.bisque-demo a{padding-block:4px;margin-block:-4px;color:#f2d9c4;text-decoration:underline;text-underline-offset:.2em;text-decoration-thickness:1px}.bisque-demo a:hover{text-decoration-thickness:2px}.bisque-demo a:focus-visible{outline:2px solid #f2d9c4;outline-offset:2px;border-radius:2px}.bisque-demo span[aria-hidden]{opacity:.5}`;

export function demoHead({ preloads, shopName, currency, cartPage }: HeadOptions): string {
  const shopify = JSON.stringify({
    shop: 'wedge-and-wheel.myshopify.com',
    locale: 'en',
    currency: { active: currency, rate: '1.0' },
    country: 'US',
    routes: { root: '/' },
    designMode: false,
    theme: { name: 'Bisque', role: 'main' },
    demo: { name: shopName },
  }).replace(/</g, '\\u003c');
  return [
    `<script>window.Shopify=${shopify};${LOAD_FEATURES}</script>`,
    ...preloads,
    `<style>${BAR_CSS}</style>`,
    cartPage ? '' : `<script>${CART_REFRESH}</script>`,
  ].join('');
}

export function demoBar(): string {
  return `<div class="bisque-demo" role="note"><span>Theme demo rendered outside Shopify</span><span aria-hidden="true">·</span><a href="${ZIP_PATH}" download>Download Bisque</a><span aria-hidden="true">·</span><a href="${GITHUB_URL}" rel="noopener">GitHub</a></div>`;
}

/** A sample gift card for /gift_cards/demo (Shopify's gift_card object; money in cents). */
export function demoGiftCard(currency: string) {
  return {
    balance: 4000,
    code: 'WHEEL4K7M2CN9X3P',
    currency,
    customer: null,
    enabled: true,
    expired: false,
    expires_on: new Date(Date.UTC(2027, 11, 1)).toISOString(),
    initial_value: 7500,
    last_four_characters: '9X3P',
    message: null,
    pass_url: null,
    product: null,
    properties: {},
    qr_identifier: 'demo-gift-card',
    recipient: null,
    send_on: null,
    template_suffix: null,
    created_at: new Date(Date.UTC(2026, 11, 1)).toISOString(),
  };
}
