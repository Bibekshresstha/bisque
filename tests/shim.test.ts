import { describe, expect, it } from 'vitest';
import { createShopifyEngine } from '../src/shim/engine';
import { ImageDrop } from '../src/shim/drops';
import { formatMoney } from '../src/shim/money';

const engine = createShopifyEngine({
  snippets: {},
  locale: { cart: { count: { one: '1 item', other: '{{ count }} items' } }, hello_html: '<b>{{ name }}</b>' },
  assetUrl: (name) => `/cdn/assets/${name}`,
});
const render = (source: string, globals: Record<string, unknown> = {}) => engine.parseAndRender(source, {}, { globals });

describe('Shopify Liquid shim', () => {
  it('formats money from cents', () => {
    expect(formatMoney(550)).toBe('$5.50');
    expect(formatMoney(123456, '{{amount_with_comma_separator}} €')).toBe('1.234,56 €');
  });

  it('prints gift card codes, Shopify-hosted files and named date formats', async () => {
    expect(await render("{{ 'abcd1234efgh5678' | format_code }}")).toBe('abcd 1234 efgh 5678');
    expect(await render("{{ 'vendor/qrcode.js' | shopify_asset_url }}")).toBe('/vendor/shopify/vendor/qrcode.js');
    const when = '2027-12-01T00:00:00.000Z';
    expect(await render("{{ when | date: format: 'date' }}|{{ when | date: format: 'abbreviated_date' }}", { when })).toBe('December 1, 2027|Dec 1, 2027');
    // A strftime string still goes to LiquidJS's date filter.
    expect(await render("{{ when | date: '%Y-%m' }}", { when })).toBe('2027-12');
  });

  it('pluralises t with count and leaves _html keys unescaped', async () => {
    expect(await render("{{ 'cart.count' | t: count: 1 }}, {{ 'cart.count' | t: count: 3 }}")).toBe('1 item, 3 items');
    expect(await render("{{ 'hello_html' | t: name: 'Tea' }}")).toBe('<b>Tea</b>');
    expect(await render("{{ 'nope' | t }}")).toContain('Translation missing');
  });

  it('builds image tags with srcset capped at the source width', async () => {
    const image = new ImageDrop({ id: 1, src: '//cdn.shopify.com/x.png', width: 928, height: 1152, alt: 'Pouch' });
    const html = await render("{{ image | image_url: width: 1600 | image_tag: widths: '240, 480, 960, 1600', loading: 'lazy' }}", { image });
    expect(html).toContain('width="928"');
    expect(html).toContain('height="1152"');
    expect(html).toContain('x.png?width=480 480w');
    expect(html).not.toContain('1600w');
    expect(html).toContain('alt="Pouch"');
  });

  it('keeps objects in default and json-escapes for script tags', async () => {
    const image = new ImageDrop({ id: 1, src: '//cdn/a.png', width: 10, height: 20, alt: '' });
    expect(await render("{% assign x = nothing | default: image %}{{ x.height }}", { image })).toBe('20');
    expect(await render('{{ v | json }}', { v: '</script>' })).toBe('"\\u003c/script\\u003e"');
  });

  it('renders form and paginate tags', async () => {
    const hooks = { __runner: { routes: { cart_add_url: '/cart/add', root_url: '/' }, formState: () => ({ posted: false, errors: null }) } };
    const form = await render("{% form 'product', product, id: 'f1', data-type: 'add' %}x{% endform %}", { ...hooks, product: {} });
    expect(form).toContain('action="/cart/add"');
    expect(form).toContain('id="f1"');
    expect(form).toContain('data-type="add"');
    expect(form).toContain('name="form_type" value="product"');
    const paged = await render('{% paginate list.items by 2 %}{{ list.items | join: "," }}|{{ paginate.pages }}|{{ paginate.next.url }}{% endpaginate %}', {
      list: { items: [1, 2, 3, 4, 5] },
      current_page: 2,
      request: { path: '/collections/x', query: 'page=2' },
    });
    expect(paged).toBe('3,4|3|/collections/x?page=3');
  });
});
