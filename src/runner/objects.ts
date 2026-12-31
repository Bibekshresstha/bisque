/**
 * Liquid objects built from the demo store, shaped like Shopify's. Each extends
 * LiquidJS's Drop so getters and methods are readable (LiquidJS only reads own
 * properties of plain objects) and heavy fields resolve lazily.
 */
import { Drop } from 'liquidjs';
import type { Catalog, CatalogCollection, CatalogMedia, CatalogProduct, CatalogVariant, MetafieldValue } from '../catalog/types.js';
import { localImageUrl } from '../catalog/images.js';
import { ColorDrop, ImageDrop } from '../shim/drops.js';
import type { ContentArticle, ContentPage, MenuLink, Store } from './store.js';

export const SITE_URL = 'https://bisque-sthbibek.vercel.app';

/** The site a JSON endpoint was asked for (JSON.stringify passes toJSON a key, so anything else means the default). */
export function siteOf(site: unknown): string {
  return typeof site === 'string' && /^https?:\/\//.test(site) ? site : SITE_URL;
}

/** A demo path as Shopify's JSON prints image URLs: absolute, on the demo's own host (Shopify's is its CDN). */
export function absoluteUrl(src: string, site: string): string {
  if (/^https?:\/\//.test(src)) return src;
  if (src.startsWith('//')) return `${new URL(site).protocol}${src}`;
  return `${new URL(site).origin}${src.startsWith('/') ? '' : '/'}${src}`;
}

/** An image's full-size file as an absolute URL (the demo serves pre-sized WebP files, not the .jpg originals). */
export function imageFileUrl(image: { src: string; width: number }, site: string): string {
  return absoluteUrl(localImageUrl(image.src, image.width, image.width) ?? image.src, site);
}

/** Protocol-relative, as product.js prints featured_image and images (//cdn.shopify.com/… on Shopify). */
function hostRelativeUrl(image: { src: string; width: number }, site: string): string {
  return imageFileUrl(image, site).replace(/^https?:/, '');
}

/** Shared per-request cache, so the same product is one drop per render. */
export class DropFactory {
  private productCache = new Map<string, ProductDrop>();
  private collectionCache = new Map<string, CollectionDrop>();

  constructor(
    readonly store: Store,
    /** ?variant= on the product page. */
    readonly selectedVariantId: number | null = null,
    readonly currentPath = '/',
  ) {}

  product(handle: string): ProductDrop | null {
    let drop = this.productCache.get(handle);
    if (!drop) {
      const product = this.store.product(handle);
      if (!product) return null;
      drop = new ProductDrop(this, product);
      this.productCache.set(handle, drop);
    }
    return drop;
  }

  collection(handle: string): CollectionDrop | null {
    let drop = this.collectionCache.get(handle);
    if (!drop) {
      const collection = this.store.collection(handle);
      if (!collection) return null;
      drop = new CollectionDrop(this, collection);
      this.collectionCache.set(handle, drop);
    }
    return drop;
  }

  products(handles: string[]): ProductDrop[] {
    return handles.map((handle) => this.product(handle)).filter((drop): drop is ProductDrop => drop !== null);
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** product.metafields.bisque.height_cm -> { type, value } */
export class MetafieldDrop extends Drop {
  readonly type: string;
  private raw: unknown;

  constructor(
    private factory: DropFactory,
    field: MetafieldValue,
  ) {
    super();
    this.type = field.type;
    this.raw = field.value;
  }

  get value(): unknown {
    switch (this.type) {
      case 'list.product_reference':
        return this.factory.products(Array.isArray(this.raw) ? (this.raw as string[]) : []);
      case 'product_reference':
        return this.factory.product(String(this.raw));
      case 'color':
        return new ColorDrop(String(this.raw));
      default:
        return this.raw;
    }
  }

  override valueOf(): string {
    const value = this.value;
    if (Array.isArray(value)) return JSON.stringify(value);
    if (value && typeof value === 'object' && !(value instanceof Drop)) return JSON.stringify(value);
    return String(value ?? '');
  }
}

class NamespaceDrop extends Drop {
  constructor(
    private factory: DropFactory,
    private fields: Record<string, MetafieldValue>,
  ) {
    super();
  }

  override liquidMethodMissing(key: string): MetafieldDrop | undefined {
    const field = this.fields[key];
    return field ? new MetafieldDrop(this.factory, field) : undefined;
  }
}

export class MetafieldsDrop extends Drop {
  constructor(
    private factory: DropFactory,
    private namespaces: Record<string, Record<string, MetafieldValue>>,
  ) {
    super();
  }

  override liquidMethodMissing(namespace: string): NamespaceDrop | undefined {
    const fields = this.namespaces[namespace];
    return fields ? new NamespaceDrop(this.factory, fields) : undefined;
  }
}

export class VariantDrop extends Drop {
  readonly id: number;
  readonly title: string;
  readonly sku: string;
  readonly available: boolean;
  readonly price: number;
  readonly compare_at_price: number | null;
  readonly options: string[];
  readonly option1: string | null;
  readonly option2: string | null;
  readonly option3: string | null;
  readonly requires_shipping = true;
  readonly taxable = true;
  readonly inventory_management: 'shopify' | null;
  readonly inventory_quantity: number;
  readonly inventory_policy = 'deny';
  readonly barcode = '';
  readonly weight = 0;
  readonly unit_price_measurement = null;
  readonly quantity_rule = { min: 1, max: null, increment: 1 };
  readonly quantity_price_breaks: unknown[] = [];
  readonly store_availabilities: unknown[] = [];
  readonly selling_plan_allocations: unknown[] = [];

  constructor(
    private parent: ProductDrop,
    private variant: CatalogVariant,
  ) {
    super();
    this.id = variant.id;
    this.title = variant.title;
    this.sku = variant.sku;
    this.available = variant.available;
    this.price = variant.price;
    this.compare_at_price = variant.compare_at_price;
    this.options = variant.options;
    this.option1 = variant.options[0] ?? null;
    this.option2 = variant.options[1] ?? null;
    this.option3 = variant.options[2] ?? null;
    // Tracked stock is how the theme says "3 left from this firing" or "4 seats left".
    this.inventory_management = typeof variant.inventory_quantity === 'number' ? 'shopify' : null;
    this.inventory_quantity = variant.inventory_quantity ?? 0;
  }

  get product(): ProductDrop {
    return this.parent;
  }

  get url(): string {
    return `${this.parent.url}?variant=${this.id}`;
  }

  get public_title(): string | null {
    return this.parent.has_only_default_variant ? null : this.title;
  }

  get image(): ImageDrop | null {
    return this.parent.images.find((image) => image.id === this.variant.image_id) ?? null;
  }

  get featured_image(): ImageDrop | null {
    return this.image;
  }

  get featured_media(): ImageDrop | null {
    return this.image;
  }

  get selected(): boolean {
    return this.parent.selected_variant?.id === this.id;
  }

  get matched(): boolean {
    return true;
  }

  get metafields(): MetafieldsDrop {
    return new MetafieldsDrop(this.parent.factory, this.variant.metafields ?? {});
  }

  toJSON(site?: unknown) {
    const base = siteOf(site);
    return {
      id: this.id,
      title: this.title,
      sku: this.sku,
      available: this.available,
      price: this.price,
      compare_at_price: this.compare_at_price,
      options: this.options,
      option1: this.option1,
      option2: this.option2,
      option3: this.option3,
      featured_image: this.image ? { ...this.image.toJSON(), src: imageFileUrl(this.image, base) } : null,
    };
  }
}

export class OptionValueDrop extends Drop {
  constructor(
    readonly name: string,
    readonly position: number,
    readonly selected: boolean,
    readonly available: boolean,
    readonly variant: VariantDrop | null,
    readonly product_url: string,
  ) {
    super();
  }

  get id(): string {
    return `${this.position}-${this.name}`;
  }

  get swatch(): null {
    return null;
  }

  override valueOf(): string {
    return this.name;
  }
}

/** A 3D model in product.media (Shopify's model object). */
export class ModelDrop extends Drop {
  readonly id: number;
  readonly alt: string;
  readonly media_type = 'model';
  readonly sources: Array<{ url: string; mime_type: string; format: string }>;

  constructor(
    entry: Extract<CatalogMedia, { kind: 'model' }>,
    readonly position: number,
    readonly preview_image: ImageDrop,
  ) {
    super();
    this.id = entry.id;
    this.alt = entry.alt;
    this.sources = [{ url: entry.src, mime_type: 'model/gltf-binary', format: 'glb' }];
  }

  toJSON() {
    return { id: this.id, alt: this.alt, media_type: this.media_type, position: this.position, sources: this.sources, preview_image: this.preview_image.toJSON() };
  }
}

export class ProductDrop extends Drop {
  readonly id: number;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string;
  readonly type: string;
  readonly tags: string[];
  readonly url: string;
  readonly description: string;
  readonly content: string;
  readonly created_at: string;
  readonly published_at: string;
  readonly template_suffix = null;
  readonly requires_selling_plan = false;
  readonly selling_plan_groups: unknown[] = [];
  readonly gift_card = false;
  readonly object_type = 'product';

  private cachedVariants: VariantDrop[] | null = null;
  private cachedImages: ImageDrop[] | null = null;

  constructor(
    readonly factory: DropFactory,
    readonly source: CatalogProduct,
  ) {
    super();
    this.id = source.id;
    this.handle = source.handle;
    this.title = source.title;
    this.vendor = source.vendor;
    this.type = source.type;
    this.tags = source.tags;
    this.url = source.url;
    this.description = source.description_html;
    this.content = source.description_html;
    this.created_at = source.created_at;
    this.published_at = source.created_at;
  }

  get available(): boolean {
    return this.source.variants.some((variant) => variant.available);
  }

  get images(): ImageDrop[] {
    this.cachedImages ??= this.source.images.map((image, index) => new ImageDrop(image, index + 1));
    return this.cachedImages;
  }

  /** Photos, then the 3D model, in Shopify's media order. */
  get media(): Array<ImageDrop | ModelDrop> {
    let photo = 0;
    return this.source.media.map((entry, index) =>
      entry.kind === 'image' ? this.images[photo++] : new ModelDrop(entry, index + 1, this.images[0] ?? new ImageDrop(entry.preview)),
    );
  }

  get featured_image(): ImageDrop | null {
    return this.images[0] ?? null;
  }

  get featured_media(): ImageDrop | null {
    return this.images[0] ?? null;
  }

  get variants(): VariantDrop[] {
    this.cachedVariants ??= this.source.variants.map((variant) => new VariantDrop(this, variant));
    return this.cachedVariants;
  }

  get first_available_variant(): VariantDrop | null {
    return this.variants.find((variant) => variant.available) ?? this.variants[0] ?? null;
  }

  /** Only set when the URL names a variant of this product (?variant=). */
  get selected_variant(): VariantDrop | null {
    const id = this.factory.selectedVariantId;
    return id ? (this.variants.find((variant) => variant.id === id) ?? null) : null;
  }

  get selected_or_first_available_variant(): VariantDrop | null {
    return this.selected_variant ?? this.first_available_variant;
  }

  get has_only_default_variant(): boolean {
    return this.source.variants.length === 1 && this.source.variants[0].title === 'Default Title';
  }

  get price(): number {
    return Math.min(...this.source.variants.map((variant) => variant.price));
  }

  get price_min(): number {
    return this.price;
  }

  get price_max(): number {
    return Math.max(...this.source.variants.map((variant) => variant.price));
  }

  get price_varies(): boolean {
    return this.price_max > this.price_min;
  }

  get compare_at_price(): number | null {
    const values = this.source.variants.map((variant) => variant.compare_at_price).filter((v): v is number => v !== null);
    return values.length ? Math.min(...values) : null;
  }

  get compare_at_price_min(): number | null {
    return this.compare_at_price;
  }

  get compare_at_price_max(): number | null {
    const values = this.source.variants.map((variant) => variant.compare_at_price).filter((v): v is number => v !== null);
    return values.length ? Math.max(...values) : null;
  }

  get options(): string[] {
    return this.source.options.map((option) => option.name);
  }

  get options_with_values() {
    const selected = this.selected_or_first_available_variant;
    return this.source.options.map((option, index) => {
      const selectedValue = selected?.options[index] ?? option.values[0];
      const values = option.values.map((value) => {
        // The variant you'd land on by switching this option and keeping the others.
        const wanted = (selected?.options ?? []).map((current, i) => (i === index ? value : current));
        const variant =
          this.variants.find((candidate) => candidate.options.every((v, i) => v === wanted[i])) ??
          this.variants.find((candidate) => candidate.options[index] === value) ??
          null;
        return new OptionValueDrop(
          value,
          index + 1,
          value === selectedValue,
          this.variants.some((candidate) => candidate.options[index] === value && candidate.available),
          variant,
          variant ? variant.url : this.url,
        );
      });
      return { name: option.name, position: index + 1, values, selected_value: selectedValue };
    });
  }

  get options_by_name(): Record<string, unknown> {
    return Object.fromEntries(this.options_with_values.map((option) => [option.name, option]));
  }

  get metafields(): MetafieldsDrop {
    return new MetafieldsDrop(this.factory, this.source.metafields);
  }

  get collections(): CollectionDrop[] {
    return this.source.collections
      .map((handle) => this.factory.collection(handle))
      .filter((drop): drop is CollectionDrop => drop !== null);
  }

  /** /products/handle.js shape. */
  toJSON(site?: unknown) {
    const base = siteOf(site);
    return {
      id: this.id,
      title: this.title,
      handle: this.handle,
      description: this.description,
      vendor: this.vendor,
      type: this.type,
      tags: this.tags,
      price: this.price,
      price_min: this.price_min,
      price_max: this.price_max,
      available: this.available,
      price_varies: this.price_varies,
      compare_at_price: this.compare_at_price,
      url: this.url,
      featured_image: this.featured_image ? hostRelativeUrl(this.featured_image, base) : null,
      images: this.images.map((image) => hostRelativeUrl(image, base)),
      options: this.source.options.map((option, index) => ({ name: option.name, position: index + 1, values: option.values })),
      variants: this.variants.map((variant) => variant.toJSON(base)),
    };
  }
}

export type FilterValue = {
  label: string;
  value: string;
  count: number;
  active: boolean;
  param_name: string;
  url_to_add: string;
  url_to_remove: string;
};

export type CollectionFilter = {
  label: string;
  param_name: string;
  type: 'list' | 'price_range' | 'boolean';
  presentation: 'text' | null;
  operator: 'OR' | 'AND';
  values: FilterValue[];
  active_values: FilterValue[];
  inactive_values: FilterValue[];
  url_to_remove: string;
  min_value?: { param_name: string; value: number | null };
  max_value?: { param_name: string; value: number | null };
  range_max?: number;
};

/** Filtering and sorting state of the page being rendered (collection or search). */
export type ListingView = {
  products: ProductDrop[];
  filters: CollectionFilter[];
  sortBy: string;
  sortOptions: Array<{ name: string; value: string }>;
};

export class CollectionDrop extends Drop {
  readonly id: number;
  readonly handle: string;
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly template_suffix = null;
  readonly default_sort_by = 'manual';
  readonly current_type = null;
  readonly current_vendor = null;
  /** Set by the runner on the collection page itself. */
  view: ListingView | null = null;

  constructor(
    private factory: DropFactory,
    readonly source: CatalogCollection,
  ) {
    super();
    this.id = source.id;
    this.handle = source.handle;
    this.title = source.title;
    this.description = source.description_html;
    this.url = source.url;
  }

  get image(): ImageDrop | null {
    return this.source.image ? new ImageDrop(this.source.image) : null;
  }

  get featured_image(): ImageDrop | null {
    return this.image ?? this.factory.products(this.source.products)[0]?.featured_image ?? null;
  }

  get all_products(): ProductDrop[] {
    return this.factory.products(this.source.products);
  }

  get products(): ProductDrop[] {
    return this.view ? this.view.products : this.all_products;
  }

  get products_count(): number {
    return this.products.length;
  }

  get all_products_count(): number {
    return this.source.products.length;
  }

  get filters(): CollectionFilter[] {
    return this.view?.filters ?? [];
  }

  get sort_by(): string {
    return this.view?.sortBy ?? '';
  }

  get sort_options(): Array<{ name: string; value: string }> {
    return this.view?.sortOptions ?? [];
  }

  get all_tags(): string[] {
    return [...new Set(this.all_products.flatMap((product) => product.tags))].sort();
  }

  get tags(): string[] {
    return this.all_tags;
  }

  get all_types(): string[] {
    return [...new Set(this.all_products.map((product) => product.type))].sort();
  }

  get metafields(): MetafieldsDrop {
    return new MetafieldsDrop(this.factory, {});
  }
}

/** `collections`: collections['handle'], collections.all, and iterable. */
export class CollectionsDrop extends Drop {
  constructor(private factory: DropFactory) {
    super();
  }

  override liquidMethodMissing(handle: string): CollectionDrop | undefined {
    return this.factory.collection(handle) ?? undefined;
  }

  get size(): number {
    return this.factory.store.catalog.collections.length;
  }

  *[Symbol.iterator](): Iterator<CollectionDrop> {
    for (const collection of this.factory.store.catalog.collections) {
      const drop = this.factory.collection(collection.handle);
      if (drop) yield drop;
    }
  }

  toArray(): CollectionDrop[] {
    return [...this];
  }
}

export class AllProductsDrop extends Drop {
  constructor(private factory: DropFactory) {
    super();
  }

  override liquidMethodMissing(handle: string): ProductDrop | undefined {
    return this.factory.product(handle) ?? undefined;
  }
}

function linkDrops(links: MenuLink[], currentPath: string): unknown[] {
  return links.map((link) => {
    const children = linkDrops(link.links ?? [], currentPath);
    const path = link.url.split('?')[0];
    const current = link.url === currentPath;
    const active = current || (path !== '/' && currentPath.split('?')[0] === path);
    return {
      title: link.title,
      url: link.url,
      handle: link.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      links: children,
      levels: children.length ? 1 : 0,
      current,
      active,
      child_current: children.some((child) => (child as { current: boolean }).current),
      child_active: children.some((child) => (child as { active: boolean }).active),
      type: path.startsWith('/collections') ? 'collection_link' : path.startsWith('/pages') ? 'page_link' : 'http_link',
    };
  });
}

export class LinklistsDrop extends Drop {
  constructor(private factory: DropFactory) {
    super();
  }

  override liquidMethodMissing(handle: string) {
    const menu = this.factory.store.content.menus[handle];
    if (!menu) return undefined;
    const links = linkDrops(menu.links, this.factory.currentPath);
    return { handle, title: menu.title, links, levels: links.some((link) => (link as { levels: number }).levels) ? 2 : 1 };
  }
}

export function pageDrop(page: ContentPage) {
  return {
    id: page.handle.length * 1000 + page.handle.charCodeAt(0),
    handle: page.handle,
    title: page.title,
    content: page.content_html,
    url: `/pages/${page.handle}`,
    template_suffix: page.template_suffix || null,
    author: 'Wedge & Wheel',
    published_at: '2026-10-01T09:00:00Z',
  };
}

export class PagesDrop extends Drop {
  constructor(private factory: DropFactory) {
    super();
  }

  override liquidMethodMissing(handle: string) {
    const page = this.factory.store.page(handle);
    return page ? pageDrop(page) : undefined;
  }
}

export class ArticleDrop extends Drop {
  readonly id: number;
  readonly handle: string;
  readonly title: string;
  readonly author: string;
  readonly content: string;
  readonly excerpt: string;
  readonly published_at: string;
  readonly created_at: string;
  readonly tags: string[];
  readonly url: string;
  readonly comments_enabled = false;
  readonly comments_count = 0;
  readonly comments: unknown[] = [];
  readonly template_suffix = null;
  readonly object_type = 'article';

  constructor(
    private factory: DropFactory,
    article: ContentArticle,
    blogHandle: string,
    private imageProduct?: string,
  ) {
    super();
    this.id = 7000 + article.handle.length;
    this.handle = article.handle;
    this.title = article.title;
    this.author = article.author;
    this.content = article.content_html;
    this.excerpt = `<p>${article.excerpt}</p>`;
    this.published_at = article.published_at;
    this.created_at = article.published_at;
    this.tags = article.tags;
    this.url = `/blogs/${blogHandle}/${article.handle}`;
  }

  get excerpt_or_content(): string {
    return this.excerpt || this.content;
  }

  get image(): ImageDrop | null {
    return this.imageProduct ? (this.factory.product(this.imageProduct)?.featured_image ?? null) : null;
  }

  get user() {
    return { name: this.author, first_name: this.author, last_name: '' };
  }

  get metafields(): MetafieldsDrop {
    return new MetafieldsDrop(this.factory, {});
  }
}

export class BlogDrop extends Drop {
  readonly id: number;
  readonly title: string;
  readonly url: string;
  readonly comments_enabled = false;
  private cached: ArticleDrop[] | null = null;

  constructor(
    private factory: DropFactory,
    readonly handle: string,
  ) {
    super();
    const blog = factory.store.blog(handle);
    this.title = blog?.title ?? handle;
    this.url = `/blogs/${handle}`;
    this.id = 6000 + handle.length;
  }

  get articles(): ArticleDrop[] {
    const blog = this.factory.store.blog(this.handle);
    this.cached ??= (blog?.articles ?? [])
      .slice()
      .sort((a, b) => b.published_at.localeCompare(a.published_at))
      .map((article) => new ArticleDrop(this.factory, article, this.handle, article.image_product));
    return this.cached;
  }

  get articles_count(): number {
    return this.articles.length;
  }

  get all_tags(): string[] {
    return [...new Set(this.articles.flatMap((article) => article.tags))].sort();
  }

  article(handle: string): ArticleDrop | null {
    return this.articles.find((article) => article.handle === handle) ?? null;
  }
}

export class BlogsDrop extends Drop {
  constructor(private factory: DropFactory) {
    super();
  }

  override liquidMethodMissing(handle: string): BlogDrop | undefined {
    return this.factory.store.blog(handle) ? new BlogDrop(this.factory, handle) : undefined;
  }
}

/** Plain text of product HTML, for meta descriptions and search. */
export function productText(product: CatalogProduct): string {
  return stripHtml(product.description_html);
}

type GlazeEntry = Catalog['glazes'][number];

/** One glaze metaobject: fields read like metafields (glaze.swatch.value). */
export class MetaobjectDrop extends Drop {
  readonly system: { type: string; handle: string; id: number };
  private fields: Record<string, MetafieldValue>;

  constructor(
    private factory: DropFactory,
    type: string,
    glaze: GlazeEntry,
    index: number,
  ) {
    super();
    this.system = { type, handle: glaze.handle, id: 9_100_000_000 + index };
    this.fields = {
      name: { type: 'single_line_text_field', value: glaze.name },
      swatch: { type: 'color', value: glaze.swatch },
      finish: { type: 'single_line_text_field', value: glaze.finish },
      cone: { type: 'single_line_text_field', value: glaze.cone },
      description: { type: 'multi_line_text_field', value: glaze.description },
      pbr: { type: 'json', value: glaze.pbr },
    };
  }

  override liquidMethodMissing(key: string): MetafieldDrop | undefined {
    const field = this.fields[key];
    return field ? new MetafieldDrop(this.factory, field) : undefined;
  }
}

/** shop.metaobjects.glaze: entries by handle, and .values in admin order. */
export class MetaobjectTypeDrop extends Drop {
  readonly values: MetaobjectDrop[];

  constructor(factory: DropFactory, type: string, glazes: GlazeEntry[]) {
    super();
    this.values = glazes.map((glaze, index) => new MetaobjectDrop(factory, type, glaze, index));
  }

  override liquidMethodMissing(handle: string): MetaobjectDrop | undefined {
    return this.values.find((entry) => entry.system.handle === handle);
  }
}

export class MetaobjectsDrop extends Drop {
  constructor(private factory: DropFactory) {
    super();
  }

  override liquidMethodMissing(type: string): MetaobjectTypeDrop | undefined {
    return type === 'glaze' ? new MetaobjectTypeDrop(this.factory, type, this.factory.store.catalog.glazes) : undefined;
  }
}
