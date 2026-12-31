/**
 * The demo runner: renders theme/ the way Shopify's storefront renderer does, for the
 * routes a theme cares about, and emulates the AJAX Cart, Section Rendering, filter and
 * predictive search APIs. Takes a Request, returns a Response.
 */
import { createHash } from 'node:crypto';
import { Drop, type Context, type Liquid, type Template } from 'liquidjs';
import { createShopifyEngine } from '../shim/engine.js';
import { escapeHtml } from '../shim/escape.js';
import type { RenderState } from '../shim/filters.js';
import { ImageDrop } from '../shim/drops.js';
import { handleize } from '../shim/filters.js';
import type { RunnerHooks } from '../shim/tags.js';
import {
  addItems,
  CART_COOKIE,
  CartDrop,
  CappedCart,
  CartError,
  changeLine,
  clearCart,
  decodeCart,
  emptyCart,
  encodeCart,
  updateCart,
  type AddItem,
  type CartState,
} from './cart.js';
import { demoBar, demoGiftCard, demoHead } from './demo.js';
import { applyFilters, buildFilters, parseFilters, SEARCH_SORT_OPTIONS, SORT_OPTIONS, sortProducts } from './listing.js';
import {
  AllProductsDrop,
  ArticleDrop,
  BlogDrop,
  BlogsDrop,
  CollectionsDrop,
  DropFactory,
  imageFileUrl,
  LinklistsDrop,
  MetaobjectsDrop,
  pageDrop,
  PagesDrop,
  productText,
  SITE_URL,
} from './objects.js';
import { matchRoute, type PageRoute } from './router.js';
import { searchStore, suggestQueries, terms } from './search.js';
import { buildSectionObject, buildThemeSettings, type ResolveContext } from './settings.js';
import { robotsTxt, sitemapXml } from './seo.js';
import type { CatalogProduct } from '../catalog/types.js';
import type { Store } from './store.js';
import { Theme, type TemplateSection, type ThemeBundle } from './theme.js';
import { parseBody } from './body.js';
import { POLICIES, policy, policyDrop, policyHtml, policyText } from './policies.js';
import { plainText } from './text.js';

/** Cart-independent pages: browsers revalidate, the Vercel CDN keeps them for an hour. */
export const CACHE_PUBLIC = {
  'Cache-Control': 'public, max-age=0, must-revalidate',
  'Vercel-CDN-Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
};
export const CACHE_PRIVATE = { 'Cache-Control': 'private, no-store' };

/** `template`: prints "page.contact"; exposes name, suffix and directory. */
class TemplateDrop extends Drop {
  readonly directory = null;
  readonly suffix: string | null;

  constructor(
    readonly name: string,
    private full: string,
  ) {
    super();
    this.suffix = full.includes('.') ? full.split('.').slice(1).join('.') : null;
  }

  override valueOf(): string {
    return this.full;
  }
}

function idHash(name: string): string {
  const hex = createHash('sha256').update(name).digest('hex').slice(0, 12);
  return String(Number.parseInt(hex, 16)).slice(0, 14).padStart(14, '1');
}

type PageContext = {
  url: URL;
  route: PageRoute;
  status: number;
  templateName: string;
  globals: Record<string, unknown>;
  state: RenderState;
  layout: string | null;
  factory: DropFactory;
  cart: CartState;
};

export type RunnerOptions = { bundle: ThemeBundle; store: Store; site?: string };

export class Runner {
  theme: Theme;
  engine: Liquid;
  readonly store: Store;
  readonly site: string;
  private parsed = new Map<string, Template[]>();

  constructor(options: RunnerOptions) {
    this.store = options.store;
    this.site = options.site ?? SITE_URL;
    this.theme = new Theme(options.bundle);
    this.engine = this.createEngine();
  }

  /** Dev server: swap in freshly read theme files. */
  reload(bundle: ThemeBundle): void {
    this.theme = new Theme(bundle);
    this.engine = this.createEngine();
    this.parsed.clear();
  }

  private createEngine(): Liquid {
    return createShopifyEngine({
      snippets: this.theme.snippets,
      locale: this.theme.locale,
      moneyFormat: this.store.catalog.shop.money_format,
      moneyWithCurrencyFormat: this.store.catalog.shop.money_with_currency_format,
      assetUrl: (name) => this.theme.assetUrl(name),
      assetContent: (name) => this.theme.assetContent(name),
    });
  }

  private parse(source: string): Template[] {
    let templates = this.parsed.get(source);
    if (!templates) {
      templates = this.engine.parse(source);
      this.parsed.set(source, templates);
    }
    return templates;
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      return await this.dispatch(request, url);
    } catch (error) {
      if (error instanceof CartError) return this.json(error.toJSON(), error.status, CACHE_PRIVATE);
      console.error(error);
      return new Response('Something went wrong rendering this page.', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CACHE_PRIVATE },
      });
    }
  }

  private async dispatch(request: Request, url: URL): Promise<Response> {
    const match = matchRoute(request.method, url.pathname);
    const cookieCart = decodeCart(readCookie(request.headers.get('cookie'), CART_COOKIE));
    const cart = cookieCart ?? emptyCart();

    switch (match.type) {
      case 'page':
        if (/application\/json/.test(request.headers.get('accept') ?? '')) {
          const resource = this.resourceJson(match.route, cart);
          if (resource) return resource;
        }
        return this.page(url, match.route, cart, Boolean(cookieCart));
      case 'product-json': {
        const product = new DropFactory(this.store).product(match.handle);
        return product ? this.json(product.toJSON(this.site), 200, CACHE_PUBLIC) : this.json({ status: 404, message: 'Not found' }, 404, CACHE_PUBLIC);
      }
      case 'cart-json':
        return this.json(new CartDrop(cart, new DropFactory(this.store)).toJSON(this.site), 200, CACHE_PRIVATE);
      case 'cart-add':
      case 'cart-change':
      case 'cart-update':
      case 'cart-clear':
        return this.cartMutation(request, url, match.type, match.ajax, cart);
      case 'cart-form': {
        const body = await parseBody(request);
        let next: CartState;
        try {
          next = updateCart(cart, body, this.store);
        } catch (error) {
          // A plain form post has no answer to show the refusal in: it keeps the capped cart.
          if (!(error instanceof CappedCart)) throw error;
          next = error.state;
        }
        if ('checkout' in body) return this.redirect('/pages/demo-checkout', next, url);
        return this.redirect('/cart', next, url);
      }
      case 'checkout':
        return this.redirect('/pages/demo-checkout', null, url);
      case 'suggest-json':
        return this.json(this.suggestJson(url), 200, CACHE_PUBLIC);
      case 'suggest-section':
        return this.page(url, { kind: 'index' }, cart, Boolean(cookieCart), match.type);
      case 'recommendations': {
        // Rendered in the context of the product's own template, so its section ids resolve.
        const id = Number(url.searchParams.get('product_id'));
        const product = this.store.catalog.products.find((entry) => entry.id === id);
        const route: PageRoute = product ? { kind: 'product', handle: product.handle } : { kind: 'not-found' };
        return this.page(url, route, cart, Boolean(cookieCart), match.type);
      }
      case 'contact':
        return this.contact(request, url);
      case 'sitemap':
        return new Response(sitemapXml(this.store, this.site), { headers: { 'Content-Type': 'application/xml; charset=utf-8', ...CACHE_PUBLIC } });
      case 'robots':
        return new Response(robotsTxt(this.site), { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CACHE_PUBLIC } });
      case 'method-not-allowed':
        return new Response('Method not allowed', { status: 405, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CACHE_PRIVATE } });
    }
  }

  // ---------------------------------------------------------------- pages

  private async page(url: URL, route: PageRoute, cart: CartState, hasCart: boolean, special?: 'suggest-section' | 'recommendations'): Promise<Response> {
    const sectionId = url.searchParams.get('section_id');
    const sectionsParam = url.searchParams.get('sections');
    const isSectionRequest = Boolean(sectionId || sectionsParam) || Boolean(special);
    // Full pages render cart-free so the CDN can share them; the theme refreshes the cart
    // from /cart.js. The cart page and section renders use the visitor's real cart.
    const useCart = route.kind === 'cart' || (isSectionRequest && hasCart);
    const context = this.buildContext(url, route, useCart ? cart : emptyCart());
    if (special === 'suggest-section') this.addPredictiveSearch(context);
    if (special === 'recommendations') this.addRecommendations(context);
    // `sections=` is how the theme refreshes the cart drawer and bubble. The CDN keys on the URL
    // alone and serves its copy even to a request with a cart cookie, so a cart-free render cached
    // here would show every shopper an empty drawer: these never go to the CDN. `section_id=`
    // renders (filters, search, recommendations) hold no cart and stay shareable.
    const cache = useCart || sectionsParam ? CACHE_PRIVATE : CACHE_PUBLIC;

    if (sectionsParam) {
      const names = sectionsParam.split(',').map((name) => name.trim()).filter(Boolean).slice(0, 5);
      return this.json(await this.renderSectionsById(context, names), 200, cache);
    }
    if (sectionId || special) {
      const html = sectionId ? await this.renderSectionById(context, sectionId) : null;
      if (html === null) return this.html('Section not found', 404, cache);
      return this.html(html, context.status, cache);
    }
    return this.html(await this.renderPage(context), context.status, cache);
  }

  buildContext(url: URL, route: PageRoute, cart: CartState): PageContext {
    const params = url.searchParams;
    const variantParam = Number(params.get('variant'));
    const currentPath = `${url.pathname}${url.search}`;
    const factory = new DropFactory(this.store, Number.isFinite(variantParam) && variantParam > 0 ? variantParam : null, currentPath);
    const resolve: ResolveContext = { factory, theme: this.theme };
    const shop = this.store.catalog.shop;
    const state: RenderState = { preloads: [], host: new URL(this.site).host };

    let status = 200;
    let template = 'index';
    let pageType = 'index';
    let title = shop.name;
    let description: string | null = 'Wheel-thrown stoneware and porcelain from a two-person studio: vases, tableware, planters and Sunday classes. A demo store for the Bisque Shopify theme.';
    let image: ImageDrop | null = new ImageDrop({ id: 1, src: `//${new URL(this.site).host}/og.png`, width: 1200, height: 630, alt: shop.name });
    let canonicalPath = url.pathname;
    let suffix: string | null = params.get('view');
    const objects: Record<string, unknown> = {};

    const notFound = () => {
      status = 404;
      template = '404';
      pageType = '404';
      title = 'Page not found';
      description = null;
    };

    switch (route.kind) {
      case 'index':
        break;
      case 'list-collections':
        template = pageType = 'list-collections';
        title = 'Collections';
        break;
      case 'collection': {
        const collection = factory.collection(route.handle);
        if (!collection) {
          notFound();
          break;
        }
        const base = collection.source.products.map((handle) => this.store.product(handle)!).filter(Boolean);
        const filters = parseFilters(params);
        const sortParam = params.get('sort_by');
        const sortBy = SORT_OPTIONS.some((option) => option.value === sortParam) ? sortParam! : 'manual';
        const products = sortProducts(applyFilters(base, filters), sortBy);
        collection.view = {
          products: factory.products(products.map((product) => product.handle)),
          filters: buildFilters(base, filters, url.pathname, params),
          sortBy,
          sortOptions: SORT_OPTIONS,
        };
        objects.collection = collection;
        template = pageType = 'collection';
        title = collection.title;
        description = plainText(collection.description) || description;
        image = collection.featured_image ?? image;
        break;
      }
      case 'product': {
        const product = factory.product(route.handle);
        if (!product) {
          notFound();
          break;
        }
        objects.product = product;
        template = pageType = 'product';
        title = product.title;
        description = productText(product.source);
        image = product.featured_image ?? image;
        canonicalPath = product.url;
        break;
      }
      case 'cart':
        template = pageType = 'cart';
        title = 'Your cart';
        break;
      case 'search': {
        template = pageType = 'search';
        const query = (params.get('q') ?? '').slice(0, 120);
        const types = (params.get('type') ?? 'product,page,article').split(',').map((type) => type.trim());
        const hits = searchStore(this.store, query, types);
        const productHits = hits.flatMap((hit) => (hit.kind === 'product' ? [hit.product] : []));
        const filters = parseFilters(params);
        const filtered = applyFilters(productHits, filters);
        const filteredProducts = new Set(filtered.map((product) => product.handle));
        // Shopify's search sorts by relevance or by price; a price order lists the products first.
        const requestedSort = params.get('sort_by') ?? '';
        const sortBy = SEARCH_SORT_OPTIONS.some((option) => option.value === requestedSort) ? requestedSort : 'relevance';
        const ordered =
          sortBy === 'relevance'
            ? hits
            : [
                ...sortProducts(filtered, sortBy).map((product) => ({ kind: 'product' as const, score: 0, product })),
                ...hits.filter((hit) => hit.kind !== 'product'),
              ];
        const results = ordered.flatMap<unknown>((hit) => {
          if (hit.kind === 'product') return filteredProducts.has(hit.product.handle) ? [factory.product(hit.product.handle)] : [];
          if (hit.kind === 'page') return [{ ...pageDrop(hit.page), object_type: 'page' }];
          const blog = new BlogDrop(factory, hit.blog);
          return [blog.article(hit.article.handle)];
        });
        objects.search = {
          performed: query.trim().length > 0,
          terms: query,
          results,
          results_count: results.length,
          types,
          filters: query.trim() ? buildFilters(productHits, filters, url.pathname, params) : [],
          sort_by: sortBy,
          default_sort_by: 'relevance',
          sort_options: SEARCH_SORT_OPTIONS,
        };
        title = query ? `Search: ${query}` : 'Search';
        description = null;
        break;
      }
      case 'page': {
        const page = this.store.page(route.handle);
        if (!page) {
          notFound();
          break;
        }
        const drop = pageDrop(page);
        objects.page = drop;
        template = pageType = 'page';
        suffix = suffix ?? drop.template_suffix;
        title = page.title;
        description = plainText(page.content_html).slice(0, 160);
        break;
      }
      case 'blog': {
        if (!this.store.blog(route.handle)) {
          notFound();
          break;
        }
        const blog = new BlogDrop(factory, route.handle);
        objects.blog = blog;
        // /blogs/journal/tagged/glazes -> the tag whose handle that is.
        const tag = route.tag ? (blog.all_tags.find((candidate) => handleize(candidate) === route.tag) ?? route.tag) : null;
        objects.current_tags = tag ? [tag] : null;
        template = pageType = 'blog';
        title = blog.title;
        description = 'Notes from the studio on glazes, firings and the wheel.';
        break;
      }
      case 'article': {
        const blog = this.store.blog(route.blog) ? new BlogDrop(factory, route.blog) : null;
        const article = blog?.article(route.handle) ?? null;
        if (!blog || !article) {
          notFound();
          break;
        }
        objects.blog = blog;
        objects.article = article as ArticleDrop;
        template = pageType = 'article';
        title = article.title;
        description = plainText(article.excerpt);
        image = article.image ?? image;
        break;
      }
      case 'password':
        template = pageType = 'password';
        title = shop.name;
        break;
      case 'policy': {
        // Shopify renders policy pages itself: no theme template, its own markup in content_for_layout.
        const entry = policy(route.handle);
        if (!entry) {
          notFound();
          break;
        }
        template = pageType = 'policy';
        title = entry.title;
        description = policyText(entry).slice(0, 160);
        break;
      }
      case 'gift-card':
        template = pageType = 'gift_card';
        objects.gift_card = demoGiftCard(shop.currency);
        title = shop.name;
        description = null;
        break;
      case 'not-found':
        notFound();
        break;
    }

    const templateName = suffix && this.theme.template(`${template}.${suffix}`) ? `${template}.${suffix}` : template;
    const page = Number(params.get('page'));
    const canonicalQuery = page > 1 ? `?page=${page}` : '';
    const routes = {
      root_url: '/',
      account_url: '/account',
      account_login_url: '/account/login',
      account_logout_url: '/account/logout',
      account_register_url: '/account/register',
      account_addresses_url: '/account/addresses',
      collections_url: '/collections',
      all_products_collection_url: '/collections/all',
      search_url: '/search',
      predictive_search_url: '/search/suggest',
      cart_url: '/cart',
      cart_add_url: '/cart/add',
      cart_change_url: '/cart/change',
      cart_clear_url: '/cart/clear',
      cart_update_url: '/cart/update',
      product_recommendations_url: '/recommendations/products',
    };

    const context: PageContext = {
      url,
      route,
      status,
      templateName,
      state,
      layout: 'theme',
      factory,
      cart,
      globals: {},
    };

    const hooks: RunnerHooks = {
      renderSection: (name) => this.renderStaticSection(context, name),
      renderGroup: (name) => this.renderGroup(context, name),
      setLayout: (name) => {
        context.layout = name;
      },
      formState: (type) => {
        const posted = (type === 'customer' && params.get('customer_posted') === 'true') || (type === 'contact' && params.get('contact_posted') === 'true');
        const error = params.get('form_error');
        return { posted, errors: error && (type === 'customer' || type === 'contact') ? [error] : null };
      },
      routes,
    };

    context.globals = {
      shop: {
        name: shop.name,
        url: this.site,
        secure_url: this.site,
        domain: new URL(this.site).host,
        permanent_domain: 'wedge-and-wheel.myshopify.com',
        currency: shop.currency,
        money_format: shop.money_format,
        money_with_currency_format: shop.money_with_currency_format,
        description,
        customer_accounts_enabled: false,
        customer_accounts_optional: true,
        enabled_payment_types: ['visa', 'master', 'american_express', 'paypal'],
        policies: POLICIES.map(policyDrop),
        privacy_policy: policyDrop(policy('privacy-policy')!),
        refund_policy: policyDrop(policy('refund-policy')!),
        shipping_policy: policyDrop(policy('shipping-policy')!),
        terms_of_service: policyDrop(policy('terms-of-service')!),
        brand: null,
        locale: 'en',
        types: [...new Set(this.store.catalog.products.map((product) => product.type))],
        products_count: this.store.catalog.products.length,
        collections_count: this.store.catalog.collections.length,
        metaobjects: new MetaobjectsDrop(factory),
      },
      settings: buildThemeSettings(resolve),
      routes,
      request: {
        page_type: pageType,
        path: url.pathname,
        query: url.searchParams.toString(),
        host: new URL(this.site).host,
        origin: this.site,
        design_mode: false,
        visual_preview_mode: false,
        locale: { iso_code: 'en', primary: true, root_url: '/', name: 'English', endonym_name: 'English' },
      },
      template: new TemplateDrop(template, templateName),
      canonical_url: `${this.site}${canonicalPath}${canonicalQuery}`,
      page_title: title,
      page_description: description,
      page_image: image,
      current_page: page > 0 ? page : 1,
      current_tags: null,
      collections: new CollectionsDrop(factory),
      all_products: new AllProductsDrop(factory),
      linklists: new LinklistsDrop(factory),
      pages: new PagesDrop(factory),
      blogs: new BlogsDrop(factory),
      cart: new CartDrop(cart, factory),
      customer: null,
      localization: {
        available_countries: [],
        available_languages: [{ iso_code: 'en', endonym_name: 'English' }],
        country: { iso_code: 'US', name: 'United States', currency: { iso_code: shop.currency, symbol: '$' } },
        language: { iso_code: 'en', endonym_name: 'English' },
      },
      powered_by_link: '<a target="_blank" rel="nofollow" href="https://www.shopify.com">Powered by Shopify</a>',
      additional_checkout_buttons: false,
      content_for_additional_checkout_buttons: '',
      ...objects,
      __runner: hooks,
      __state: state,
    };
    return context;
  }

  private addPredictiveSearch(context: PageContext): void {
    const params = context.url.searchParams;
    const query = (params.get('q') ?? '').slice(0, 120);
    const limit = Math.min(10, Math.max(1, Number(params.get('resources[limit]')) || 4));
    const hits = searchStore(this.store, query);
    const factory = context.factory;
    const lowered = query.toLowerCase();
    context.globals.predictive_search = {
      performed: terms(query).length > 0,
      terms: query,
      types: ['query', 'product', 'collection', 'page', 'article'],
      resources: {
        products: hits.flatMap((hit) => (hit.kind === 'product' ? [factory.product(hit.product.handle)] : [])).slice(0, limit),
        collections: this.store.catalog.collections
          .filter((collection) => lowered && collection.title.toLowerCase().includes(lowered))
          .map((collection) => factory.collection(collection.handle))
          .slice(0, limit),
        pages: hits.flatMap((hit) => (hit.kind === 'page' ? [pageDrop(hit.page)] : [])).slice(0, limit),
        articles: hits.flatMap((hit) => (hit.kind === 'article' ? [new BlogDrop(factory, hit.blog).article(hit.article.handle)] : [])).slice(0, limit),
        queries: suggestQueries(this.store, query, 3),
      },
    };
  }

  private addRecommendations(context: PageContext): void {
    const params = context.url.searchParams;
    const id = Number(params.get('product_id'));
    const limit = Math.min(10, Math.max(1, Number(params.get('limit')) || 4));
    const intent = params.get('intent') === 'complementary' ? 'complementary' : 'related';
    const source = this.store.catalog.products.find((product) => product.id === id);
    let handles: string[] = [];
    if (source) {
      const others = this.store.catalog.products.filter((product) => product.id !== id && product.type !== 'Class');
      const glazes = (product: CatalogProduct) => product.options.find((option) => option.name === 'Glaze')?.values ?? [];
      const sameGlaze = (product: CatalogProduct) => glazes(product).some((glaze) => glazes(source).includes(glaze));
      if (intent === 'complementary') {
        // Something from another collection in a glaze this piece also comes in (a mug for a plate).
        handles = others.filter((product) => sameGlaze(product) && !product.collections.some((handle) => source.collections.includes(handle))).map((product) => product.handle);
      } else {
        const sameType = others.filter((product) => product.type === source.type);
        const sameCollection = others.filter((product) => product.collections.some((handle) => source.collections.includes(handle)));
        handles = [...new Set([...sameType, ...sameCollection].map((product) => product.handle))];
      }
    }
    const products = context.factory.products(handles).slice(0, limit);
    context.globals.recommendations = { performed: true, products, products_count: products.length, intent };
  }

  private sectionGlobals(context: PageContext, section: unknown): Record<string, unknown> {
    return { ...context.globals, section };
  }

  private async renderSectionInstance(
    context: PageContext,
    type: string,
    id: string,
    entry: TemplateSection,
    index: number,
    location: string,
    groupClass = '',
  ): Promise<string> {
    const file = this.theme.section(type);
    if (!file) return `<!-- section ${escapeHtml(type)} is missing -->`;
    const section = buildSectionObject(id, file.schema, entry, { factory: context.factory, theme: this.theme }, index, location);
    const inner = await this.engine.render(this.parse(file.source), {}, { globals: this.sectionGlobals(context, section) });
    const tag = file.schema.tag ?? 'div';
    const className = ['shopify-section', groupClass, file.schema.class].filter(Boolean).join(' ');
    return `<${tag} id="shopify-section-${escapeHtml(id)}" class="${escapeHtml(className)}">${inner}</${tag}>`;
  }

  private templateEntries(context: PageContext) {
    const template = this.theme.template(context.templateName);
    if (!template) return [];
    const prefix = `template--${idHash(context.templateName)}`;
    return template.order
      .filter((key) => template.sections[key] && !template.sections[key].disabled)
      .map((key, index) => ({ id: `${prefix}__${key}`, entry: template.sections[key], index: index + 1 }));
  }

  private groupEntries(name: string) {
    const group = this.theme.group(name);
    if (!group) return [];
    const prefix = `sections--${idHash(name)}`;
    return group.order
      .filter((key) => group.sections[key] && !group.sections[key].disabled)
      .map((key, index) => ({ id: `${prefix}__${key}`, entry: group.sections[key], index: index + 1, group: name }));
  }

  private async renderStaticSection(context: PageContext, type: string): Promise<string> {
    const stored = this.theme.staticSection(type);
    const schema = this.theme.section(type)?.schema;
    const entry: TemplateSection = stored ?? { type, settings: schema?.default?.settings ?? {} };
    return this.renderSectionInstance(context, type, type, { ...entry, type }, 1, 'static');
  }

  private async renderGroup(context: PageContext, name: string): Promise<string> {
    const parts: string[] = [];
    for (const item of this.groupEntries(name)) {
      parts.push(await this.renderSectionInstance(context, item.entry.type, item.id, item.entry, item.index, name, `shopify-section-group-${name}`));
    }
    return parts.join('');
  }

  async renderPage(context: PageContext): Promise<string> {
    const template = this.theme.template(context.templateName);
    if (template?.layout === false) context.layout = null;
    else if (typeof template?.layout === 'string') context.layout = template.layout;

    const head = () =>
      demoHead({
        preloads: context.state.preloads,
        shopName: this.store.catalog.shop.name,
        currency: this.store.catalog.shop.currency,
        cartPage: context.route.kind === 'cart',
      });
    // A Liquid template (gift_card.liquid) renders whole; with {% layout none %} it is the full page.
    const liquidSource = template ? undefined : this.theme.file(`templates/${context.templateName}.liquid`);
    if (liquidSource !== undefined) {
      const page = await this.engine.render(this.parse(liquidSource), {}, { globals: { ...context.globals, content_for_header: head() } });
      const layout = context.layout ? this.theme.layout(context.layout) : null;
      const html = layout
        ? await this.engine.render(this.parse(layout), {}, { globals: { ...context.globals, content_for_layout: page, content_for_header: head() } })
        : page;
      return html.replace(/<body([^>]*)>/, (tag: string) => `${tag}${demoBar()}`);
    }

    const parts: string[] = [];
    for (const item of this.templateEntries(context)) {
      parts.push(await this.renderSectionInstance(context, item.entry.type, item.id, item.entry, item.index, 'template'));
    }
    const policyPage = context.route.kind === 'policy' && context.status === 200 ? policy(context.route.handle) : null;
    if (policyPage) parts.push(policyHtml(policyPage));
    const content = parts.join('');
    if (!context.layout) return content;
    const layout = this.theme.layout(context.layout);
    if (!layout) return content;
    const html = await this.engine.render(this.parse(layout), {}, {
      globals: { ...context.globals, content_for_layout: content, content_for_header: head() },
    });
    return html.replace(/<body([^>]*)>/, (tag: string) => `${tag}${demoBar()}`);
  }

  /** Section Rendering API: a template section id, a group section id, or a section file name. */
  async renderSectionById(context: PageContext, id: string): Promise<string | null> {
    const fromTemplate = this.templateEntries(context).find((item) => item.id === id);
    if (fromTemplate) return this.renderSectionInstance(context, fromTemplate.entry.type, id, fromTemplate.entry, fromTemplate.index, 'template');
    for (const group of ['header-group', 'footer-group']) {
      const fromGroup = this.groupEntries(group).find((item) => item.id === id);
      if (fromGroup) return this.renderSectionInstance(context, fromGroup.entry.type, id, fromGroup.entry, fromGroup.index, group, `shopify-section-group-${group}`);
    }
    if (/^[a-z0-9-]+$/.test(id) && this.theme.section(id)) return this.renderStaticSection(context, id);
    return null;
  }

  async renderSectionsById(context: PageContext, ids: string[]): Promise<Record<string, string | null>> {
    const result: Record<string, string | null> = {};
    for (const id of ids) result[id] = await this.renderSectionById(context, id);
    return result;
  }

  // ---------------------------------------------------------------- cart

  private async cartMutation(
    request: Request,
    url: URL,
    type: 'cart-add' | 'cart-change' | 'cart-update' | 'cart-clear',
    ajax: boolean,
    cart: CartState,
  ): Promise<Response> {
    const body = request.method === 'GET' ? Object.fromEntries(url.searchParams) : await parseBody(request);
    let next: CartState;
    let added: ReturnType<typeof addItems>['touched'] | null = null;
    try {
      switch (type) {
        case 'cart-add': {
          const items: AddItem[] = Array.isArray(body.items) ? (body.items as AddItem[]) : [{ id: body.id, quantity: body.quantity, properties: body.properties }];
          const result = addItems(cart, items, this.store);
          next = result.state;
          added = result.touched;
          break;
        }
        case 'cart-change':
          next = changeLine(cart, body, this.store);
          break;
        case 'cart-update':
          next = updateCart(cart, body, this.store);
          break;
        default:
          next = clearCart(cart);
      }
    } catch (error) {
      // Past the stock the cart keeps what it could take and still answers 422 with why, as
      // Shopify's add.js does: the cookie carries the capped cart.
      if (!(error instanceof CappedCart)) throw error;
      if (!ajax) return this.redirect('/cart', error.state, url);
      return this.json(error.toJSON(), error.status, { ...CACHE_PRIVATE, 'Set-Cookie': cartCookie(error.state, url) });
    }

    if (!ajax) return this.redirect('/cart', next, url);

    const factory = new DropFactory(this.store);
    const cartDrop = new CartDrop(next, factory);
    let payload: Record<string, unknown>;
    if (added) {
      const keys = new Set(added.map((line) => `${line.variantId}:${JSON.stringify(line.properties)}`));
      const items = cartDrop.items.filter((item) => keys.has(`${item.variant_id}:${JSON.stringify(item.properties)}`)).map((item) => item.toJSON(this.site));
      payload = Array.isArray(body.items) ? { items } : { ...(items[0] ?? {}) };
    } else {
      payload = cartDrop.toJSON(this.site);
    }

    const sections = typeof body.sections === 'string' ? body.sections.split(',') : Array.isArray(body.sections) ? (body.sections as string[]) : [];
    if (sections.length) {
      const target = new URL(typeof body.sections_url === 'string' && body.sections_url.startsWith('/') ? body.sections_url : '/', url);
      const match = matchRoute('GET', target.pathname);
      const route: PageRoute = match.type === 'page' ? match.route : { kind: 'index' };
      const context = this.buildContext(target, route, next);
      payload.sections = await this.renderSectionsById(context, sections.map((name) => name.trim()).filter(Boolean).slice(0, 5));
    }
    return this.json(payload, 200, { ...CACHE_PRIVATE, 'Set-Cookie': cartCookie(next, url) });
  }

  private redirect(location: string, cart: CartState | null, url: URL): Response {
    const headers: Record<string, string> = { Location: location, ...CACHE_PRIVATE };
    if (cart) headers['Set-Cookie'] = cartCookie(cart, url);
    return new Response(null, { status: 303, headers });
  }

  private async contact(request: Request, url: URL): Promise<Response> {
    const body = await parseBody(request);
    const type = body.form_type === 'contact' ? 'contact' : 'customer';
    const fields = (type === 'contact' ? body.contact : body.contact ?? body.customer) as Record<string, unknown> | undefined;
    const email = String(fields?.email ?? '').trim();
    const referer = request.headers.get('referer');
    let back = '/';
    if (referer) {
      try {
        const ref = new URL(referer);
        if (ref.host === url.host) back = ref.pathname;
      } catch {
        back = '/';
      }
    }
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    // No fragment: the browser keeps the form's own #id from the action URL.
    const flag = valid ? `${type}_posted=true` : 'form_error=email';
    return new Response(null, { status: 303, headers: { Location: `${back}?${flag}`, ...CACHE_PRIVATE } });
  }

  private suggestJson(url: URL) {
    const query = (url.searchParams.get('q') ?? '').slice(0, 120);
    const limit = Math.min(10, Math.max(1, Number(url.searchParams.get('resources[limit]')) || 4));
    const hits = searchStore(this.store, query);
    const factory = new DropFactory(this.store);
    const money = (cents: number) => (cents / 100).toFixed(2);
    const products = hits.flatMap((hit) => {
      if (hit.kind !== 'product') return [];
      const product = factory.product(hit.product.handle)!;
      const image = product.featured_image;
      return [
        {
          id: product.id,
          title: product.title,
          handle: product.handle,
          url: product.url,
          available: product.available,
          price: money(product.price),
          price_min: money(product.price_min),
          price_max: money(product.price_max),
          compare_at_price_max: money(product.compare_at_price_max ?? 0),
          vendor: product.vendor,
          type: product.type,
          tags: product.tags,
          body: product.description,
          image: image ? imageFileUrl(image, this.site) : null,
          featured_image: image ? { url: imageFileUrl(image, this.site), alt: image.alt, width: image.width, height: image.height, aspect_ratio: image.aspect_ratio } : null,
        },
      ];
    });
    return {
      resources: {
        results: {
          queries: suggestQueries(this.store, query, 3),
          products: products.slice(0, limit),
          collections: this.store.catalog.collections
            .filter((collection) => query && collection.title.toLowerCase().includes(query.toLowerCase()))
            .slice(0, limit)
            .map((collection) => ({ id: collection.id, title: collection.title, handle: collection.handle, url: collection.url })),
          pages: hits.flatMap((hit) => (hit.kind === 'page' ? [{ title: hit.page.title, handle: hit.page.handle, url: `/pages/${hit.page.handle}` }] : [])).slice(0, limit),
          articles: hits
            .flatMap((hit) => (hit.kind === 'article' ? [{ title: hit.article.title, handle: hit.article.handle, url: `/blogs/${hit.blog}/${hit.article.handle}` }] : []))
            .slice(0, limit),
        },
      },
    };
  }

  // ---------------------------------------------------------------- responses

  private html(body: string, status: number, headers: Record<string, string>): Response {
    return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers } });
  }

  /** Shopify answers most page URLs fetched with `Accept: application/json` with the resource
      itself, `?sections=` or not (checked on a live store, 2026-12-31): a product gives
      {"product":…}, a collection {"collection":…}, a page {"page":…}, a policy {"policy":…},
      /collections {"collections":…}, /cart the cart and an article a 404. Only the home page,
      search and blogs render the sections. Mirrored here (with a stub body) so a theme fetch
      that sends the header fails in the demo too instead of only on Shopify. */
  private resourceJson(route: PageRoute, cart: CartState): Response | null {
    switch (route.kind) {
      case 'cart':
        return this.json(new CartDrop(cart, new DropFactory(this.store)).toJSON(this.site), 200, CACHE_PRIVATE);
      case 'product':
      case 'collection':
      case 'page':
      case 'policy':
        return this.json({ [route.kind]: { handle: route.handle } }, 200, CACHE_PRIVATE);
      case 'list-collections':
        return this.json({ collections: [] }, 200, CACHE_PRIVATE);
      case 'article':
        return this.json({ errors: 'Not found' }, 404, CACHE_PRIVATE);
      default:
        return null;
    }
  }

  private json(body: unknown, status: number, headers: Record<string, string>): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
  }
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

/** Readable by the theme's JS, like Shopify's own `cart` cookie. Two weeks, like Shopify. */
export function cartCookie(cart: CartState, url: URL): string {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${CART_COOKIE}=${encodeCart(cart)}; Path=/; Max-Age=1209600; SameSite=Lax${secure}`;
}

export type { Context };
