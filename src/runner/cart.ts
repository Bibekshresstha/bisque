/**
 * A stateless cookie cart that behaves like Shopify's AJAX Cart API
 * (/cart.js, /cart/add.js, /cart/change.js, /cart/update.js, /cart/clear.js).
 * The whole cart lives in the `cart` cookie, so any function instance can serve it.
 */
import { createHash, randomBytes } from 'node:crypto';
import { Drop } from 'liquidjs';
import { ImageDrop } from '../shim/drops.js';
import { imageFileUrl, siteOf } from './objects.js';
import type { DropFactory, ProductDrop, VariantDrop } from './objects.js';
import type { Store } from './store.js';

export type CartLine = { variantId: number; quantity: number; properties: Record<string, string> };
export type CartState = { token: string; lines: CartLine[]; note: string; attributes: Record<string, string> };

export const CART_COOKIE = 'cart';
export const MAX_QUANTITY = 99;
export const MAX_LINES = 40;

export class CartError extends Error {
  constructor(
    readonly status: number,
    readonly description: string,
    /** Shopify's `message`: "Cart Error" in its docs; a stock refusal repeats the description. */
    readonly heading = 'Cart Error',
  ) {
    super(description);
  }

  toJSON() {
    return { status: this.status, message: this.heading, description: this.description };
  }
}

/** A request the cart half-honours, as Shopify does past the stock: it keeps the capped amounts
    (`state`) and still answers 422 with why. */
export class CappedCart extends CartError {
  constructor(
    description: string,
    readonly state: CartState,
  ) {
    super(422, description, description);
  }
}

export function emptyCart(): CartState {
  return { token: randomBytes(12).toString('hex'), lines: [], note: '', attributes: {} };
}

type Packed = { t: string; i: Array<[number, number, Record<string, string>?]>; n?: string; a?: Record<string, string> };

export function encodeCart(state: CartState): string {
  const packed: Packed = {
    t: state.token,
    i: state.lines.map((line) =>
      Object.keys(line.properties).length ? [line.variantId, line.quantity, line.properties] : [line.variantId, line.quantity],
    ),
  };
  if (state.note) packed.n = state.note;
  if (Object.keys(state.attributes).length) packed.a = state.attributes;
  return Buffer.from(JSON.stringify(packed)).toString('base64url');
}

/** Reads the cookie; anything malformed is an empty cart, never an error. */
export function decodeCart(value: string | undefined | null): CartState | null {
  if (!value) return null;
  try {
    const packed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Packed;
    if (typeof packed.t !== 'string' || !Array.isArray(packed.i)) return null;
    const lines = packed.i
      .filter((entry) => Array.isArray(entry) && Number.isInteger(entry[0]) && Number.isInteger(entry[1]) && entry[1] > 0)
      .slice(0, MAX_LINES)
      .map(([variantId, quantity, properties]) => ({
        variantId,
        quantity: Math.min(MAX_QUANTITY, quantity),
        properties: properties && typeof properties === 'object' ? properties : {},
      }));
    return {
      token: packed.t.slice(0, 64),
      lines,
      note: typeof packed.n === 'string' ? packed.n.slice(0, 500) : '',
      attributes: packed.a && typeof packed.a === 'object' ? packed.a : {},
    };
  } catch {
    return null;
  }
}

export function lineKey(line: CartLine): string {
  const props = Object.keys(line.properties).length
    ? createHash('sha256').update(JSON.stringify(Object.entries(line.properties).sort())).digest('hex').slice(0, 12)
    : '0';
  return `${line.variantId}:${props}`;
}

function cleanProperties(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (value === null || value === undefined || value === '') continue;
    result[String(key).slice(0, 60)] = String(value).slice(0, 200);
  }
  return result;
}

function toQuantity(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : fallback;
}

export type AddItem = { id: unknown; quantity?: unknown; properties?: unknown };

/* Stock, as Shopify sells a variant that tracks inventory and stops at zero ("deny"): every
   variant in the demo catalog does (the seed sets the same on the store). Lines that differ only
   by their properties share the variant's stock. Checked on the live store (2026-12-31):
   - add.js with `items` and change.js take the most they can and answer 422, in one of two
     sentences: "Only 3 items were added to your cart due to availability." when the line rose
     to the stock, "The maximum quantity of this item is already in your cart." when the cart
     already held it all. `message` repeats `description` (the docs show "Cart Error").
   - A sold-out variant: 422 "The product 'Everyday Mug - Tenmoku' is already sold out."
   - update.js, and add.js with a flat `{id, quantity}`, do not look at the stock at all: they
     answer 200 and the cart holds more than the shelf until checkout refuses it. The theme sends
     quantities through change.js and `items` for that reason. The runner still caps update.js
     (with change.js's words) so the demo cart never holds more than the shelf.
   - change.js cuts a line that is already over the stock back to it, even when asked for the
     same amount; here a cart saved before the stock fell keeps its lines until they rise.
   Going down is always allowed. */
function stockOf(store: Store, variantId: number): { stock: number } | null {
  const found = store.variantsById.get(variantId);
  const stock = found?.variant.inventory_quantity;
  if (!found || typeof stock !== 'number') return null;
  return { stock: Math.max(0, stock) };
}

function nameOf({ product, variant }: { product: { title: string; variants: unknown[] }; variant: { title: string } }) {
  return product.variants.length > 1 ? `${product.title} - ${variant.title}` : product.title;
}

const AT_MAXIMUM = 'The maximum quantity of this item is already in your cart.';
const onlyAdded = (count: number) =>
  count === 1 ? 'Only 1 item was added to your cart due to availability.' : `Only ${count} items were added to your cart due to availability.`;

const inCart = (lines: CartLine[], variantId: number) =>
  lines.reduce((sum, line) => (line.variantId === variantId ? sum + line.quantity : sum), 0);

/** Brings every variant that rose past its stock back down to it (never below what `before`
    held), taking first from the lines that grew. Returns the refusal to send, if any. */
function capToStock(lines: CartLine[], before: CartLine[], store: Store): string | null {
  let refusal: string | null = null;
  const previous = new Map(before.map((line) => [lineKey(line), line.quantity]));
  for (const variantId of new Set(lines.map((line) => line.variantId))) {
    const limit = stockOf(store, variantId);
    if (!limit) continue;
    const allowed = Math.max(limit.stock, inCart(before, variantId));
    let excess = inCart(lines, variantId) - allowed;
    if (excess <= 0) continue;
    refusal ??= inCart(before, variantId) >= allowed ? AT_MAXIMUM : onlyAdded(allowed);
    const own = lines.filter((line) => line.variantId === variantId).reverse();
    for (const grownOnly of [true, false]) {
      for (const line of own) {
        const floor = grownOnly ? Math.min(line.quantity, previous.get(lineKey(line)) ?? 0) : 0;
        const cut = Math.min(excess, line.quantity - floor);
        line.quantity -= cut;
        excess -= cut;
      }
    }
  }
  return refusal;
}

/** /cart/add.js: adds each item (merging into an identical line). Returns the lines touched. */
export function addItems(state: CartState, items: AddItem[], store: Store): { state: CartState; touched: CartLine[] } {
  if (items.length === 0) throw new CartError(422, 'No items were given to add.');
  const lines = state.lines.map((line) => ({ ...line }));
  const touched: CartLine[] = [];
  let refusal: string | null = null;
  for (const item of items) {
    const variantId = Number(item.id);
    const found = store.variantsById.get(variantId);
    // Shopify's docs show both 404 and 422 for this one; the runner answers 404.
    if (!found) throw new CartError(404, 'Cannot find variant');
    const limit = stockOf(store, variantId);
    if (!found.variant.available || limit?.stock === 0) {
      const soldOut = `The product '${nameOf(found)}' is already sold out.`;
      throw new CartError(422, soldOut, soldOut);
    }
    let quantity = toQuantity(item.quantity, 1) || 1;
    if (limit) {
      const room = limit.stock - inCart(lines, variantId);
      if (quantity > room) {
        refusal ??= room > 0 ? onlyAdded(limit.stock) : AT_MAXIMUM;
        quantity = room;
        if (quantity <= 0) continue;
      }
    }
    const candidate: CartLine = { variantId, quantity, properties: cleanProperties(item.properties) };
    const existing = lines.find((line) => lineKey(line) === lineKey(candidate));
    if (existing) {
      existing.quantity = Math.min(MAX_QUANTITY, existing.quantity + quantity);
      touched.push(existing);
    } else {
      if (lines.length >= MAX_LINES) throw new CartError(422, 'The cart is full.');
      candidate.quantity = Math.min(MAX_QUANTITY, quantity);
      lines.push(candidate);
      touched.push(candidate);
    }
  }
  if (refusal) throw new CappedCart(refusal, { ...state, lines });
  return { state: { ...state, lines }, touched };
}

/** /cart/change.js: one line by `line` (1-based), `id` as a line key, or `id` as a variant id. */
export function changeLine(
  state: CartState,
  input: { id?: unknown; line?: unknown; quantity?: unknown; properties?: unknown },
  store: Store,
): CartState {
  const lines = state.lines.map((line) => ({ ...line }));
  let index = -1;
  if (input.line !== undefined && input.line !== null && input.line !== '') {
    index = Number(input.line) - 1;
  } else if (typeof input.id === 'string' && input.id.includes(':')) {
    index = lines.findIndex((line) => lineKey(line) === input.id);
  } else if (input.id !== undefined) {
    index = lines.findIndex((line) => line.variantId === Number(input.id));
  }
  if (!Number.isInteger(index) || index < 0 || index >= lines.length) {
    throw new CartError(400, 'That line is not in the cart.');
  }
  const quantity = toQuantity(input.quantity, lines[index].quantity);
  if (input.properties !== undefined) lines[index].properties = cleanProperties(input.properties);
  if (quantity === 0) lines.splice(index, 1);
  else lines[index].quantity = Math.min(MAX_QUANTITY, quantity);
  const refusal = capToStock(lines, state.lines, store);
  if (refusal) throw new CappedCart(refusal, { ...state, lines: lines.filter((line) => line.quantity > 0) });
  return { ...state, lines };
}

/** /cart/update.js: { updates: {variantId|key: qty} | [qty...], note, attributes }. */
export function updateCart(
  state: CartState,
  input: { updates?: unknown; note?: unknown; attributes?: unknown },
  store: Store,
): CartState {
  let lines = state.lines.map((line) => ({ ...line }));
  if (Array.isArray(input.updates)) {
    lines = lines
      .map((line, index) => ({ ...line, quantity: Math.min(MAX_QUANTITY, toQuantity((input.updates as unknown[])[index], line.quantity)) }))
      .filter((line) => line.quantity > 0);
  } else if (input.updates && typeof input.updates === 'object') {
    for (const [id, value] of Object.entries(input.updates as Record<string, unknown>)) {
      const quantity = Math.min(MAX_QUANTITY, toQuantity(value, 0));
      const matches = id.includes(':')
        ? lines.filter((line) => lineKey(line) === id)
        : lines.filter((line) => line.variantId === Number(id));
      if (matches.length) {
        for (const line of matches) line.quantity = quantity;
      } else if (quantity > 0 && !id.includes(':')) {
        if (!store.variantsById.has(Number(id))) throw new CartError(404, 'Cannot find variant');
        lines.push({ variantId: Number(id), quantity, properties: {} });
      }
    }
    lines = lines.filter((line) => line.quantity > 0);
  }
  const refusal = capToStock(lines, state.lines, store);
  lines = lines.filter((line) => line.quantity > 0);
  const note = typeof input.note === 'string' ? input.note.slice(0, 500) : state.note;
  const attributes = { ...state.attributes };
  if (input.attributes && typeof input.attributes === 'object') {
    for (const [key, value] of Object.entries(input.attributes as Record<string, unknown>)) {
      if (value === '' || value === null) delete attributes[key];
      else attributes[key.slice(0, 60)] = String(value).slice(0, 200);
    }
  }
  if (refusal) throw new CappedCart(refusal, { ...state, lines, note, attributes });
  return { ...state, lines, note, attributes };
}

export function clearCart(state: CartState): CartState {
  return { ...state, lines: [], note: '', attributes: {} };
}

/** Lines whose variant still exists (the catalog can change between builds). */
function liveLines(state: CartState, store: Store) {
  return state.lines.flatMap((line) => {
    const found = store.variantsById.get(line.variantId);
    return found ? [{ line, ...found }] : [];
  });
}

export class LineItemDrop extends Drop {
  readonly id: number;
  readonly key: string;
  readonly quantity: number;
  readonly properties: Record<string, string>;
  readonly variant_id: number;
  readonly discounts: unknown[] = [];
  readonly line_level_discount_allocations: unknown[] = [];
  readonly line_level_total_discount = 0;
  readonly total_discount = 0;
  readonly selling_plan_allocation = null;
  readonly unit_price_measurement = null;
  readonly gift_card = false;
  readonly requires_shipping = true;
  readonly item_components: unknown[] = [];

  constructor(
    readonly product: ProductDrop,
    readonly variant: VariantDrop,
    line: CartLine,
    readonly index: number,
  ) {
    super();
    this.id = variant.id;
    this.key = lineKey(line);
    this.quantity = line.quantity;
    this.properties = line.properties;
    this.variant_id = variant.id;
  }

  get product_id(): number {
    return this.product.id;
  }
  get title(): string {
    return this.product.has_only_default_variant ? this.product.title : `${this.product.title} - ${this.variant.title}`;
  }
  get price(): number {
    return this.variant.price;
  }
  get original_price(): number {
    return this.variant.price;
  }
  get final_price(): number {
    return this.variant.price;
  }
  get line_price(): number {
    return this.variant.price * this.quantity;
  }
  get original_line_price(): number {
    return this.line_price;
  }
  get final_line_price(): number {
    return this.line_price;
  }
  get sku(): string {
    return this.variant.sku;
  }
  get vendor(): string {
    return this.product.vendor;
  }
  get url(): string {
    return this.variant.url;
  }
  get image(): ImageDrop | null {
    return this.variant.image ?? this.product.featured_image;
  }
  get options_with_values(): Array<{ name: string; value: string }> {
    return this.product.options.map((name, index) => ({ name, value: this.variant.options[index] ?? '' }));
  }
  get url_to_remove(): string {
    return `/cart/change?line=${this.index}&quantity=0`;
  }
  get has_components(): boolean {
    return false;
  }

  toJSON(site?: unknown) {
    const image = this.image;
    const base = siteOf(site);
    return {
      id: this.id,
      properties: this.properties,
      quantity: this.quantity,
      variant_id: this.variant_id,
      key: this.key,
      title: this.title,
      price: this.price,
      original_price: this.original_price,
      discounted_price: this.final_price,
      line_price: this.line_price,
      original_line_price: this.original_line_price,
      total_discount: 0,
      discounts: [],
      sku: this.sku,
      grams: 0,
      vendor: this.vendor,
      taxable: true,
      product_id: this.product_id,
      product_has_only_default_variant: this.product.has_only_default_variant,
      gift_card: false,
      final_price: this.final_price,
      final_line_price: this.final_line_price,
      url: this.url,
      featured_image: image
        ? { aspect_ratio: image.aspect_ratio, alt: image.alt, height: image.height, url: imageFileUrl(image, base), width: image.width }
        : null,
      image: image ? imageFileUrl(image, base) : null,
      handle: this.product.handle,
      requires_shipping: true,
      product_type: this.product.type,
      product_title: this.product.title,
      product_description: this.product.description.replace(/<[^>]*>/g, ''),
      variant_title: this.product.has_only_default_variant ? null : this.variant.title,
      variant_options: this.variant.options,
      options_with_values: this.options_with_values,
      line_level_discount_allocations: [],
      line_level_total_discount: 0,
    };
  }
}

export class CartDrop extends Drop {
  readonly items: LineItemDrop[];
  readonly note: string;
  readonly attributes: Record<string, string>;
  readonly token: string;
  readonly currency: { iso_code: string };
  readonly total_discount = 0;
  readonly cart_level_discount_applications: unknown[] = [];
  readonly discount_applications: unknown[] = [];
  readonly taxes_included = false;
  readonly duties_included = false;

  constructor(state: CartState, factory: DropFactory) {
    super();
    const store = factory.store;
    this.items = liveLines(state, store).flatMap(({ line, product }, index) => {
      const drop = factory.product(product.handle);
      const variant = drop?.variants.find((candidate) => candidate.id === line.variantId);
      return drop && variant ? [new LineItemDrop(drop, variant, line, index + 1)] : [];
    });
    this.note = state.note;
    this.attributes = state.attributes;
    this.token = state.token;
    this.currency = { iso_code: store.catalog.shop.currency };
  }

  get item_count(): number {
    return this.items.reduce((sum, item) => sum + item.quantity, 0);
  }
  get total_price(): number {
    return this.items.reduce((sum, item) => sum + item.final_line_price, 0);
  }
  get original_total_price(): number {
    return this.total_price;
  }
  get items_subtotal_price(): number {
    return this.total_price;
  }
  get checkout_charge_amount(): number {
    return this.total_price;
  }
  get requires_shipping(): boolean {
    return this.items.length > 0;
  }
  get 'empty?'(): boolean {
    return this.items.length === 0;
  }
  get empty(): boolean {
    return this.items.length === 0;
  }

  toJSON(site?: unknown) {
    return {
      token: this.token,
      note: this.note || null,
      attributes: this.attributes,
      original_total_price: this.original_total_price,
      total_price: this.total_price,
      total_discount: 0,
      total_weight: 0,
      item_count: this.item_count,
      items: this.items.map((item) => item.toJSON(siteOf(site))),
      requires_shipping: this.requires_shipping,
      currency: this.currency.iso_code,
      items_subtotal_price: this.items_subtotal_price,
      cart_level_discount_applications: [],
    };
  }
}
