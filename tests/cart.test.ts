import { describe, expect, it } from 'vitest';
import { addItems, changeLine, decodeCart, emptyCart, encodeCart, lineKey, updateCart } from '../src/runner/cart';
import { BASE, cookieOf, get, postJson, sampleVariant, store } from './helpers';

const mug = sampleVariant('everyday-mug');
const bowl = sampleVariant('tea-bowl');

describe('cookie cart', () => {
  it('round-trips through the cookie and ignores garbage', () => {
    const { state } = addItems(emptyCart(), [{ id: mug, quantity: 2, properties: { 'Gift note': 'Happy birthday' } }], store);
    const decoded = decodeCart(encodeCart(state));
    expect(decoded?.lines).toEqual(state.lines);
    expect(decodeCart('not-base64-json')).toBeNull();
    expect(decodeCart(undefined)).toBeNull();
  });

  it('merges identical lines and keeps lines with different properties apart', () => {
    let { state } = addItems(emptyCart(), [{ id: mug }], store);
    ({ state } = addItems(state, [{ id: mug, quantity: 2 }], store));
    ({ state } = addItems(state, [{ id: mug, properties: { 'Gift note': 'Happy birthday', _ref: 'a' } }], store));
    expect(state.lines).toHaveLength(2);
    expect(state.lines[0].quantity).toBe(3);
    expect(lineKey(state.lines[0])).not.toBe(lineKey(state.lines[1]));
  });

  it('changes and removes lines by line number or key', () => {
    let { state } = addItems(emptyCart(), [{ id: mug }, { id: bowl }], store);
    state = changeLine(state, { line: 2, quantity: 4 });
    expect(state.lines[1].quantity).toBe(4);
    state = changeLine(state, { id: lineKey(state.lines[0]), quantity: 0 });
    expect(state.lines.map((line) => line.variantId)).toEqual([bowl]);
    expect(() => changeLine(state, { line: 9, quantity: 1 })).toThrow();
  });

  it('updates quantities, the note and attributes', () => {
    let { state } = addItems(emptyCart(), [{ id: mug }], store);
    state = updateCart(state, { updates: { [mug]: 5 }, note: 'Wrap the mug separately', attributes: { gift: 'yes' } }, store);
    expect(state.lines[0].quantity).toBe(5);
    expect(state.note).toBe('Wrap the mug separately');
    expect(state.attributes.gift).toBe('yes');
  });

  it('rejects unknown variants with Shopify-shaped errors', () => {
    expect(() => addItems(emptyCart(), [{ id: 1 }], store)).toThrow(/no longer available/);
  });
});

describe('AJAX Cart API', () => {
  it('adds, reads, changes and clears through the endpoints', async () => {
    const added = await postJson('/cart/add.js', { items: [{ id: mug, quantity: 2 }] });
    expect(added.status).toBe(200);
    expect(added.headers.get('cache-control')).toContain('no-store');
    const body = (await added.json()) as { items: Array<{ variant_id: number; quantity: number; line_price: number }> };
    expect(body.items[0]).toMatchObject({ variant_id: mug, quantity: 2 });
    const cookie = cookieOf(added);
    expect(cookie).toMatch(/^cart=/);

    const read = (await (await get('/cart.js', cookie)).json()) as { item_count: number; total_price: number };
    expect(read.item_count).toBe(2);
    expect(read.total_price).toBe(body.items[0].line_price);

    const changed = await postJson('/cart/change.js', { line: 1, quantity: 1 }, cookie);
    expect(((await changed.json()) as { item_count: number }).item_count).toBe(1);

    const cleared = await postJson('/cart/clear.js', {}, cookieOf(changed));
    expect(((await cleared.json()) as { item_count: number }).item_count).toBe(0);
  });

  it('adds a table setting in one request and renders the requested sections', async () => {
    const setting = ['dinner-plate', 'side-plate', 'cereal-bowl'].map((handle) => ({
      id: sampleVariant(handle),
      quantity: 1,
      properties: { 'Gift note': 'Happy birthday', _ref: 'abc' },
    }));
    const response = await postJson('/cart/add.js', { items: setting, sections: 'cart-drawer,cart-icon-bubble', sections_url: '/' });
    const body = (await response.json()) as { items: unknown[]; sections: Record<string, string> };
    expect(body.items).toHaveLength(3);
    expect(body.sections['cart-icon-bubble']).toContain('cart-count');
    expect(body.sections['cart-drawer']).toContain('Gift note: Happy birthday');
    expect(body.sections['cart-drawer']).not.toContain('_ref');
  });

  it('names each line\'s controls with the options that tell it apart', async () => {
    const [first, second] = store.product('intro-to-the-wheel')!.variants;
    const response = await postJson('/cart/add.js', {
      items: [{ id: first.id, quantity: 1 }, { id: second.id, quantity: 1 }, { id: mug, quantity: 1 }],
      sections: 'cart-drawer',
      sections_url: '/',
    });
    const drawer = ((await response.json()) as { sections: Record<string, string> }).sections['cart-drawer'];
    const names = [...drawer.matchAll(/<span class="visually-hidden">((?:One more|One fewer|Remove) [^<]*)<\/span>|<label class="visually-hidden"[^>]*>(Quantity of [^<]*)<\/label>/g)].map(
      (match) => match[1] ?? match[2],
    );
    expect(names).toHaveLength(12);
    expect(new Set(names).size).toBe(12);
    expect(names).toContain(`One more Intro to the Wheel, ${first.title}`);
    expect(names).toContain(`Quantity of Intro to the Wheel, ${second.title}`);
    expect(names).toContain(`Remove Intro to the Wheel, ${second.title}`);
    // Only options with a choice are named: the mug's glaze, never a lone "Default Title".
    expect(names).toContain(`One fewer Everyday Mug, ${store.product('everyday-mug')!.variants[0].title}`);
    expect(names.join('|')).not.toContain('Default Title');
  });

  it('answers 422/404 JSON errors like Shopify', async () => {
    const response = await postJson('/cart/add.js', { id: 12345, quantity: 1 });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ message: 'Cart Error' });
  });

  it('redirects form posts to the cart page', async () => {
    const response = await (await import('./helpers')).runner.handle(
      new Request(`${BASE}/cart/add`, { method: 'POST', body: new URLSearchParams({ id: String(mug), quantity: '1' }) }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/cart');
  });
});
