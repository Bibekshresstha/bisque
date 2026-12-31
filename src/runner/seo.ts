import type { Store } from './store.js';

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function sitemapXml(store: Store, site: string): string {
  const paths = [
    '/',
    '/collections',
    ...store.catalog.collections.map((collection) => `/collections/${collection.handle}`),
    '/collections/all',
    ...store.catalog.products.map((product) => `/products/${product.handle}`),
    ...store.content.pages.filter((page) => page.handle !== 'demo-checkout').map((page) => `/pages/${page.handle}`),
    ...Object.entries(store.content.blogs).flatMap(([handle, blog]) => [
      `/blogs/${handle}`,
      ...blog.articles.map((article) => `/blogs/${handle}/${article.handle}`),
    ]),
  ];
  const urls = paths.map((path) => `  <url><loc>${escapeXml(`${site}${path}`)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt(site: string): string {
  return [
    'User-agent: *',
    'Disallow: /cart',
    'Disallow: /checkout',
    'Disallow: /pages/demo-checkout',
    'Disallow: /search',
    'Disallow: /*?*filter.',
    'Disallow: /*?*sort_by',
    'Allow: /',
    '',
    `Sitemap: ${site}/sitemap.xml`,
    '',
  ].join('\n');
}
