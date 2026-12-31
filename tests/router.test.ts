import { describe, expect, it } from 'vitest';
import { matchRoute } from '../src/runner/router';

describe('matchRoute', () => {
  it('maps the storefront pages', () => {
    expect(matchRoute('GET', '/')).toEqual({ type: 'page', route: { kind: 'index' } });
    expect(matchRoute('GET', '/collections/tableware')).toEqual({ type: 'page', route: { kind: 'collection', handle: 'tableware' } });
    expect(matchRoute('GET', '/collections/tableware/products/tea-bowl')).toEqual({ type: 'page', route: { kind: 'product', handle: 'tea-bowl' } });
    expect(matchRoute('GET', '/products/tea-bowl/')).toEqual({ type: 'page', route: { kind: 'product', handle: 'tea-bowl' } });
    expect(matchRoute('GET', '/pages/about')).toEqual({ type: 'page', route: { kind: 'page', handle: 'about' } });
    expect(matchRoute('GET', '/policies/privacy-policy')).toEqual({ type: 'page', route: { kind: 'policy', handle: 'privacy-policy' } });
    expect(matchRoute('GET', '/blogs/journal/two-firings')).toEqual({ type: 'page', route: { kind: 'article', blog: 'journal', handle: 'two-firings' } });
    expect(matchRoute('GET', '/blogs/journal/tagged/glazes')).toEqual({ type: 'page', route: { kind: 'blog', handle: 'journal', tag: 'glazes' } });
    expect(matchRoute('GET', '/gift_cards/demo')).toEqual({ type: 'page', route: { kind: 'gift-card' } });
    expect(matchRoute('GET', '/nope/really')).toEqual({ type: 'page', route: { kind: 'not-found' } });
  });

  it('maps the AJAX APIs', () => {
    expect(matchRoute('GET', '/cart.js')).toEqual({ type: 'cart-json' });
    expect(matchRoute('POST', '/cart/add.js')).toEqual({ type: 'cart-add', ajax: true });
    expect(matchRoute('POST', '/cart/add')).toEqual({ type: 'cart-add', ajax: false });
    expect(matchRoute('GET', '/cart/change')).toEqual({ type: 'cart-change', ajax: false });
    expect(matchRoute('GET', '/cart/add.js')).toEqual({ type: 'method-not-allowed' });
    expect(matchRoute('GET', '/products/tea-bowl.js')).toEqual({ type: 'product-json', handle: 'tea-bowl' });
    expect(matchRoute('GET', '/search/suggest.json')).toEqual({ type: 'suggest-json' });
    expect(matchRoute('GET', '/recommendations/products')).toEqual({ type: 'recommendations' });
    expect(matchRoute('POST', '/contact')).toEqual({ type: 'contact' });
  });
});
