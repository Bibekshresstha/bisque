/** Maps a storefront URL to what Shopify would serve there. Pure, so it is unit-tested. */

export type PageRoute =
  | { kind: 'index' }
  | { kind: 'list-collections' }
  | { kind: 'collection'; handle: string }
  | { kind: 'product'; handle: string }
  | { kind: 'cart' }
  | { kind: 'search' }
  | { kind: 'page'; handle: string }
  | { kind: 'blog'; handle: string; tag: string | null }
  | { kind: 'article'; blog: string; handle: string }
  | { kind: 'password' }
  | { kind: 'gift-card' }
  | { kind: 'policy'; handle: string }
  | { kind: 'not-found' };

export type Route =
  | { type: 'page'; route: PageRoute }
  | { type: 'product-json'; handle: string }
  | { type: 'cart-json' }
  | { type: 'cart-add'; ajax: boolean }
  | { type: 'cart-change'; ajax: boolean }
  | { type: 'cart-update'; ajax: boolean }
  | { type: 'cart-clear'; ajax: boolean }
  | { type: 'cart-form' }
  | { type: 'suggest-json' }
  | { type: 'suggest-section' }
  | { type: 'recommendations' }
  | { type: 'contact' }
  | { type: 'sitemap' }
  | { type: 'robots' }
  | { type: 'checkout' }
  | { type: 'method-not-allowed' };

const HANDLE = '([a-z0-9][a-z0-9-]*)';

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function matchRoute(method: string, pathname: string): Route {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const get = method === 'GET' || method === 'HEAD';
  const post = method === 'POST';

  // AJAX Cart API.
  if (path === '/cart.js' || path === '/cart.json') return get ? { type: 'cart-json' } : { type: 'method-not-allowed' };
  const cartAction = /^\/cart\/(add|change|update|clear)(\.js|\.json)?$/.exec(path);
  if (cartAction) {
    const ajax = Boolean(cartAction[2]);
    const action = cartAction[1] as 'add' | 'change' | 'update' | 'clear';
    // Shopify allows GET for change/clear links (item.url_to_remove).
    if (!post && !(get && (action === 'change' || action === 'clear') && !ajax)) return { type: 'method-not-allowed' };
    return { type: `cart-${action}`, ajax } as Route;
  }
  if (path === '/cart') return post ? { type: 'cart-form' } : { type: 'page', route: { kind: 'cart' } };
  if (path === '/checkout' || path.startsWith('/checkouts')) return { type: 'checkout' };

  if (path === '/contact') return post ? { type: 'contact' } : { type: 'page', route: { kind: 'not-found' } };
  if (!get) return { type: 'method-not-allowed' };

  if (path === '/') return { type: 'page', route: { kind: 'index' } };
  if (path === '/password') return { type: 'page', route: { kind: 'password' } };
  // Shopify serves gift cards from checkout; the demo shows the theme's gift_card template with a sample card.
  if (path === '/gift_cards/demo') return { type: 'page', route: { kind: 'gift-card' } };
  if (path === '/sitemap.xml') return { type: 'sitemap' };
  if (path === '/robots.txt') return { type: 'robots' };
  if (path === '/search') return { type: 'page', route: { kind: 'search' } };
  if (path === '/search/suggest.json') return { type: 'suggest-json' };
  if (path === '/search/suggest') return { type: 'suggest-section' };
  if (path === '/recommendations/products' || path === '/recommendations/products.json') return { type: 'recommendations' };
  if (path === '/collections') return { type: 'page', route: { kind: 'list-collections' } };

  let match = new RegExp(`^/products/${HANDLE}\\.js$`).exec(path);
  if (match) return { type: 'product-json', handle: match[1] };
  match = new RegExp(`^/(?:collections/${HANDLE}/)?products/${HANDLE}$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'product', handle: match[2] } };
  match = new RegExp(`^/collections/${HANDLE}$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'collection', handle: match[1] } };
  match = new RegExp(`^/pages/${HANDLE}$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'page', handle: match[1] } };
  match = new RegExp(`^/blogs/${HANDLE}/tagged/([^/]+)$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'blog', handle: match[1], tag: decode(match[2]) } };
  match = new RegExp(`^/blogs/${HANDLE}/${HANDLE}$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'article', blog: match[1], handle: match[2] } };
  match = new RegExp(`^/blogs/${HANDLE}$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'blog', handle: match[1], tag: null } };
  match = new RegExp(`^/policies/${HANDLE}$`).exec(path);
  if (match) return { type: 'page', route: { kind: 'policy', handle: match[1] } };

  return { type: 'page', route: { kind: 'not-found' } };
}
