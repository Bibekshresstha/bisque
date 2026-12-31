/** Storefront search and predictive search over the demo store. */
import type { CatalogProduct } from '../catalog/types.js';
import type { ContentArticle, ContentPage, Store } from './store.js';

function plain(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function fold(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

export function terms(query: string): string[] {
  return fold(query)
    .split(/[^a-z0-9-]+/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0);
}

function productHaystack(product: CatalogProduct): { title: string; body: string } {
  const fields = product.metafields.bisque ?? {};
  const glazes = product.options.filter((option) => option.name === 'Glaze').flatMap((option) => option.values);
  const extra = [...['clay_body', 'maker', 'edition'].map((key) => fields[key]?.value), ...glazes]
    .filter((value) => typeof value === 'string')
    .join(' ');
  return {
    title: fold(product.title),
    body: fold([product.type, product.tags.join(' '), plain(product.description_html), extra].join(' ')),
  };
}

/** Every term must appear (as a word prefix) in the title or body. Title hits rank first. */
function score(haystack: { title: string; body: string }, words: string[]): number {
  let total = 0;
  for (const word of words) {
    const pattern = new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    if (pattern.test(haystack.title)) total += 3;
    else if (pattern.test(haystack.body)) total += 1;
    else return 0;
  }
  return total;
}

export type SearchHit =
  | { kind: 'product'; score: number; product: CatalogProduct }
  | { kind: 'page'; score: number; page: ContentPage }
  | { kind: 'article'; score: number; article: ContentArticle; blog: string };

export function searchStore(store: Store, query: string, types: string[] = ['product', 'page', 'article']): SearchHit[] {
  const words = terms(query);
  if (words.length === 0) return [];
  const hits: SearchHit[] = [];
  if (types.includes('product')) {
    for (const product of store.catalog.products) {
      const value = score(productHaystack(product), words);
      if (value) hits.push({ kind: 'product', score: value, product });
    }
  }
  if (types.includes('page')) {
    for (const page of store.content.pages) {
      const value = score({ title: fold(page.title), body: fold(plain(page.content_html)) }, words);
      if (value) hits.push({ kind: 'page', score: value, page });
    }
  }
  if (types.includes('article')) {
    for (const [blog, data] of Object.entries(store.content.blogs)) {
      for (const article of data.articles) {
        const value = score({ title: fold(article.title), body: fold(`${article.tags.join(' ')} ${plain(article.content_html)}`) }, words);
        if (value) hits.push({ kind: 'article', score: value, article, blog });
      }
    }
  }
  const order = { product: 0, article: 1, page: 2 };
  return hits.sort((a, b) => b.score - a.score || order[a.kind] - order[b.kind]);
}

/** Query suggestions: glazes and kinds of pot that start with what was typed. */
export function suggestQueries(store: Store, query: string, limit: number): Array<{ text: string; styled_text: string; url: string }> {
  const typed = fold(query.trim());
  if (!typed) return [];
  const pool = new Set<string>();
  for (const product of store.catalog.products) {
    pool.add(product.type.toLowerCase());
    for (const option of product.options) {
      if (option.name === 'Glaze') for (const value of option.values) pool.add(value.toLowerCase());
    }
  }
  return [...pool]
    .filter((text) => fold(text).startsWith(typed) && fold(text) !== typed)
    .sort()
    .slice(0, limit)
    .map((text) => ({
      text,
      styled_text: `<mark>${text.slice(0, typed.length)}</mark>${text.slice(typed.length)}`,
      url: `/search?q=${encodeURIComponent(text)}&type=product`,
    }));
}
