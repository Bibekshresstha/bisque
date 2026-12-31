/**
 * Storefront filtering and sorting, emulating Shopify's Search & Discovery filters:
 * filter.v.availability, filter.v.price.gte/lte and filter.p.m.<ns>.<key> list filters,
 * with counts, url_to_add / url_to_remove and the sort_by options.
 */
import type { CatalogProduct } from '../catalog/types.js';
import type { CollectionFilter, FilterValue } from './objects.js';

type ListFilterDef = {
  label: string;
  param: string;
  /** Value(s) a product has for this filter. */
  values: (product: CatalogProduct) => string[];
  /** Display order; values not listed come after, alphabetically. */
  order?: string[];
  labels?: Record<string, string>;
};

function metafieldText(product: CatalogProduct, namespace: string, key: string): string[] {
  const field = product.metafields[namespace]?.[key];
  if (!field || field.value === null || field.value === undefined) return [];
  return Array.isArray(field.value) ? field.value.map(String) : [String(field.value)];
}

/** The demo store's filter setup (what a merchant configures in Search & Discovery). */
export const LIST_FILTERS: ListFilterDef[] = [
  {
    label: 'Availability',
    param: 'filter.v.availability',
    values: (product) => [product.variants.some((variant) => variant.available) ? '1' : '0'],
    order: ['1', '0'],
    labels: { '1': 'In stock', '0': 'Out of stock' },
  },
  {
    label: 'Glaze',
    param: 'filter.v.option.glaze',
    values: (product) => {
      const index = product.options.findIndex((option) => option.name === 'Glaze');
      return index < 0 ? [] : [...new Set(product.variants.map((variant) => variant.options[index]))];
    },
    order: ['Celadon', 'Ash', 'Tenmoku', 'Speckled white', 'Iron red', 'Unglazed'],
  },
  {
    label: 'Edition',
    param: 'filter.p.m.bisque.edition',
    values: (product) => metafieldText(product, 'bisque', 'edition'),
    order: ['Studio line', 'Small batch', 'One of a kind', 'Class'],
  },
  {
    label: 'Type',
    param: 'filter.p.product_type',
    values: (product) => [product.type],
    order: ['Vase', 'Jar', 'Mug', 'Cup', 'Bowl', 'Plate', 'Pitcher', 'Teapot', 'Planter', 'Class'],
  },
];

export const PRICE_GTE = 'filter.v.price.gte';
export const PRICE_LTE = 'filter.v.price.lte';

export const SORT_OPTIONS = [
  { value: 'manual', name: 'Featured' },
  { value: 'best-selling', name: 'Best selling' },
  { value: 'title-ascending', name: 'Alphabetically, A–Z' },
  { value: 'title-descending', name: 'Alphabetically, Z–A' },
  { value: 'price-ascending', name: 'Price, low to high' },
  { value: 'price-descending', name: 'Price, high to low' },
  { value: 'created-ascending', name: 'Date, old to new' },
  { value: 'created-descending', name: 'Date, new to old' },
];

/** search.sort_options on Shopify: relevance and the two price orders. */
export const SEARCH_SORT_OPTIONS = [
  { value: 'relevance', name: 'Relevance' },
  { value: 'price-ascending', name: 'Price, low to high' },
  { value: 'price-descending', name: 'Price, high to low' },
];

export type ActiveFilters = {
  lists: Record<string, string[]>;
  /** Cents, or null for no limit. */
  priceMin: number | null;
  priceMax: number | null;
};

function parseMoney(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const amount = Number.parseFloat(value.replace(/,/g, ''));
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

export function parseFilters(params: URLSearchParams): ActiveFilters {
  const lists: Record<string, string[]> = {};
  for (const def of LIST_FILTERS) {
    const values = params.getAll(def.param).filter(Boolean);
    if (values.length) lists[def.param] = [...new Set(values)];
  }
  return { lists, priceMin: parseMoney(params.get(PRICE_GTE)), priceMax: parseMoney(params.get(PRICE_LTE)) };
}

function minPrice(product: CatalogProduct): number {
  return Math.min(...product.variants.map((variant) => variant.price));
}

function matchesPrice(product: CatalogProduct, filters: ActiveFilters): boolean {
  if (filters.priceMin === null && filters.priceMax === null) return true;
  return product.variants.some(
    (variant) =>
      (filters.priceMin === null || variant.price >= filters.priceMin) &&
      (filters.priceMax === null || variant.price <= filters.priceMax),
  );
}

/** Products matching every active filter, optionally ignoring one list filter (for its counts). */
export function applyFilters(products: CatalogProduct[], filters: ActiveFilters, ignore?: string): CatalogProduct[] {
  return products.filter((product) => {
    for (const def of LIST_FILTERS) {
      if (def.param === ignore) continue;
      const wanted = filters.lists[def.param];
      if (!wanted?.length) continue;
      const has = def.values(product);
      if (!wanted.some((value) => has.includes(value))) return false;
    }
    return ignore === 'price' || matchesPrice(product, filters);
  });
}

export function sortProducts(products: CatalogProduct[], sortBy: string): CatalogProduct[] {
  const list = products.slice();
  const byTitle = (a: CatalogProduct, b: CatalogProduct) => a.title.localeCompare(b.title);
  switch (sortBy) {
    case 'title-ascending':
      return list.sort(byTitle);
    case 'title-descending':
      return list.sort((a, b) => byTitle(b, a));
    case 'price-ascending':
      return list.sort((a, b) => minPrice(a) - minPrice(b) || byTitle(a, b));
    case 'price-descending':
      return list.sort((a, b) => minPrice(b) - minPrice(a) || byTitle(a, b));
    case 'created-ascending':
      return list.sort((a, b) => a.created_at.localeCompare(b.created_at));
    case 'created-descending':
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    default:
      return list;
  }
}

/** A URL for the same page with params changed; filter changes always reset ?page. */
function withParams(path: string, params: URLSearchParams, change: (next: URLSearchParams) => void): string {
  const next = new URLSearchParams(params);
  next.delete('page');
  next.delete('section_id');
  next.delete('sections');
  change(next);
  const query = next.toString();
  return `${path}${query ? `?${query}` : ''}`;
}

export function buildFilters(
  base: CatalogProduct[],
  filters: ActiveFilters,
  path: string,
  params: URLSearchParams,
): CollectionFilter[] {
  const result: CollectionFilter[] = [];
  for (const def of LIST_FILTERS) {
    const pool = applyFilters(base, filters, def.param);
    const present = [...new Set(base.flatMap((product) => def.values(product)))];
    if (present.length === 0) continue;
    const order = def.order ?? [];
    present.sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.localeCompare(b);
    });
    const activeList = filters.lists[def.param] ?? [];
    const values: FilterValue[] = present.map((value) => {
      const active = activeList.includes(value);
      return {
        label: def.labels?.[value] ?? value,
        value,
        count: pool.filter((product) => def.values(product).includes(value)).length,
        active,
        param_name: def.param,
        url_to_add: withParams(path, params, (next) => next.append(def.param, value)),
        url_to_remove: withParams(path, params, (next) => {
          const kept = next.getAll(def.param).filter((v) => v !== value);
          next.delete(def.param);
          for (const v of kept) next.append(def.param, v);
        }),
      };
    });
    result.push({
      label: def.label,
      param_name: def.param,
      type: 'list',
      presentation: 'text',
      operator: 'OR',
      values,
      active_values: values.filter((value) => value.active),
      inactive_values: values.filter((value) => !value.active),
      url_to_remove: withParams(path, params, (next) => next.delete(def.param)),
    });
  }

  // Price: range_max is the highest price in the listing, ignoring the price filter itself.
  const rangeMax = Math.max(0, ...base.flatMap((product) => product.variants.map((variant) => variant.price)));
  const priceValues: FilterValue[] = [];
  result.splice(1, 0, {
    label: 'Price',
    param_name: 'filter.v.price',
    type: 'price_range',
    presentation: null,
    operator: 'AND',
    values: priceValues,
    active_values: priceValues,
    inactive_values: [],
    url_to_remove: withParams(path, params, (next) => {
      next.delete(PRICE_GTE);
      next.delete(PRICE_LTE);
    }),
    min_value: { param_name: PRICE_GTE, value: filters.priceMin },
    max_value: { param_name: PRICE_LTE, value: filters.priceMax },
    range_max: rangeMax,
  });
  return result;
}
