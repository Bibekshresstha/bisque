import { describe, expect, it } from 'vitest';
import { addItems, CappedCart, changeLine, decodeCart, emptyCart, encodeCart, lineKey, updateCart } from '../src/runner/cart';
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
    state = changeLine(state, { line: 2, quantity: 4 }, store);
    expect(state.lines[1].quantity).toBe(4);
    state = changeLine(state, { id: lineKey(state.lines[0]), quantity: 0 }, store);
    expect(state.lines.map((line) => line.variantId)).toEqual([bowl]);
    expect(() => changeLine(state, { line: 9, quantity: 1 }, store)).toThrow();
  });

  it('updates quantities, the note and attributes', () => {
    let { state } = addItems(emptyCart(), [{ id: mug }], store);
    state = updateCart(state, { updates: { [mug]: 5 }, note: 'Wrap the mug separately', attributes: { gift: 'yes' } }, store);
    expect(state.lines[0].quantity).toBe(5);
    expect(state.note).toBe('Wrap the mug separately');
    expect(state.attributes.gift).toBe('yes');
  });

  it('rejects unknown variants with Shopify-shaped errors', () => {
    expect(() => addItems(emptyCart(), [{ id: 1 }], store)).toThrow(/Cannot find variant/);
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

  it('sells no more than the stock, like a Shopify variant that tracks inventory and denies overselling', async () => {
    // The first wheel class date has 2 seats left (the product page says so).
    const date = store.product('intro-to-the-wheel')!.variants[0];
    expect(date.inventory_quantity).toBe(2);
    // Shopify's words, from a live store (2026-12-31); `message` repeats `description`.
    const said = (description: string) => ({ status: 422, message: description, description });
    const onlyTwo = said('Only 2 items were added to your cart due to availability.');
    const atMaximum = said('The maximum quantity of this item is already in your cart.');
    const quantities = async (cookie: string) =>
      ((await (await get('/cart.js', cookie)).json()) as { items: Array<{ quantity: number }> }).items.map((item) => item.quantity);

    // add.js, as Shopify documents it: past the stock it adds the most it can, then answers 422.
    const tooMany = await postJson('/cart/add.js', { id: date.id, quantity: 3 });
    expect(tooMany.status).toBe(422);
    expect(await tooMany.json()).toEqual(onlyTwo);
    expect(await quantities(cookieOf(tooMany))).toEqual([2]);

    const one = await postJson('/cart/add.js', { id: date.id, quantity: 1 });
    const oneMore = await postJson('/cart/add.js', { id: date.id, quantity: 2 }, cookieOf(one));
    expect(oneMore.status).toBe(422);
    expect(await oneMore.json()).toEqual(onlyTwo);
    expect(await quantities(cookieOf(oneMore))).toEqual([2]);
    // All of the stock already in the cart: the other answer, and nothing changes.
    const third = await postJson('/cart/add.js', { id: date.id, quantity: 1 }, cookieOf(oneMore));
    expect(third.status).toBe(422);
    expect(await third.json()).toEqual(atMaximum);
    expect(await quantities(cookieOf(third))).toEqual([2]);

    // change.js caps the same way, as on Shopify. Shopify's update.js does not look at the stock;
    // the runner caps it too, so the demo cart never holds more than the shelf.
    const cookie = cookieOf(one);
    const raised = await postJson('/cart/change.js', { line: 1, quantity: 3 }, cookie);
    expect(raised.status).toBe(422);
    expect(await raised.json()).toEqual(onlyTwo);
    expect(await quantities(cookieOf(raised))).toEqual([2]);
    const updated = await postJson('/cart/update.js', { updates: { [date.id]: 5 } }, cookie);
    expect(updated.status).toBe(422);
    expect(await updated.json()).toEqual(onlyTwo);
    expect(await quantities(cookieOf(updated))).toEqual([2]);

    // Going down is always fine, and other lines are not held to this date's stock.
    const fewer = await postJson('/cart/change.js', { line: 1, quantity: 1 }, cookieOf(updated));
    expect(fewer.status).toBe(200);
    const mugs = await postJson('/cart/update.js', { updates: { [mug]: 6 } }, cookieOf(fewer));
    expect(((await mugs.json()) as { item_count: number }).item_count).toBe(7);
  });

  it('refuses a sold-out variant in Shopify\'s words and adds nothing', async () => {
    const product = store.product('everyday-mug')!;
    const soldOut = product.variants.find((variant) => variant.inventory_quantity === 0)!;
    const response = await postJson('/cart/add.js', { id: soldOut.id, quantity: 1 });
    expect(response.status).toBe(422);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.json()).toEqual({
      status: 422,
      message: `The product 'Everyday Mug - ${soldOut.title}' is already sold out.`,
      description: `The product 'Everyday Mug - ${soldOut.title}' is already sold out.`,
    });
  });

  it('holds lines that differ only by their properties to the stock they share', () => {
    const date = store.product('intro-to-the-wheel')!.variants[0].id;
    const { state } = addItems(emptyCart(), [{ id: date, properties: { Name: 'Ana' } }, { id: date, properties: { Name: 'Ben' } }], store);
    const capped = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        if (error instanceof CappedCart) return error;
      }
      throw new Error('expected the cart to cap');
    };
    const added = capped(() => addItems(state, [{ id: date, properties: { Name: 'Cy' } }], store));
    expect(added.description).toBe('The maximum quantity of this item is already in your cart.');
    expect(added.state.lines.map((line) => line.properties.Name)).toEqual(['Ana', 'Ben']);
    // Raising one line takes only the growth back: the other booking keeps its seat.
    const changed = capped(() => changeLine(state, { line: 1, quantity: 2 }, store));
    expect(changed.state.lines.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it('redirects form posts to the cart page', async () => {
    const response = await (await import('./helpers')).runner.handle(
      new Request(`${BASE}/cart/add`, { method: 'POST', body: new URLSearchParams({ id: String(mug), quantity: '1' }) }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/cart');
  });

  it('applies the amounts a Check out post carries, as Shopify does, before going to checkout', async () => {
    const vase = sampleVariant('bud-vase');
    const added = await postJson('/cart/add.js', { items: [{ id: mug, quantity: 1 }, { id: vase, quantity: 2 }] });
    const quantities = async (cookie: string) =>
      ((await (await get('/cart.js', cookie)).json()) as { items: Array<{ variant_id: number; quantity: number }> }).items.map(
        (item) => [item.variant_id, item.quantity],
      );
    const order = await quantities(cookieOf(added));
    // The cart form's enctype: one updates[] per line, in line order, then the Check out button.
    const body = new FormData();
    body.append('form_type', 'cart');
    body.append('updates[]', order[0][0] === mug ? '3' : '0');
    body.append('updates[]', order[1][0] === mug ? '3' : '0');
    body.append('checkout', '');
    const response = await (await import('./helpers')).runner.handle(
      new Request(`${BASE}/cart`, { method: 'POST', body, headers: { cookie: cookieOf(added) } }),
    );
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, BASE).pathname).toBe('/pages/demo-checkout');
    expect(await quantities(cookieOf(response))).toEqual([[mug, 3]]);
  });
});
