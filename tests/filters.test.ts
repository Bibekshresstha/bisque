import { describe, expect, it } from 'vitest';
import { applyFilters, buildFilters, parseFilters, sortProducts } from '../src/runner/listing';
import { get, store } from './helpers';

const tableware = store.collection('tableware')!.products.map((handle) => store.product(handle)!);
const handles = (products: Array<{ handle: string }>) => products.map((product) => product.handle).sort();

describe('storefront filters', () => {
  it('parses Shopify filter params, prices in currency units', () => {
    const filters = parseFilters(new URLSearchParams('filter.v.option.glaze=Celadon&filter.v.option.glaze=Tenmoku&filter.v.price.gte=40&filter.v.price.lte=96.50'));
    expect(filters.lists['filter.v.option.glaze']).toEqual(['Celadon', 'Tenmoku']);
    expect(filters.priceMin).toBe(4000);
    expect(filters.priceMax).toBe(9650);
  });

  it('ORs values inside a filter and ANDs across filters', () => {
    const tenmokuOrIron = applyFilters(tableware, parseFilters(new URLSearchParams('filter.v.option.glaze=Tenmoku&filter.v.option.glaze=Iron+red')));
    expect(handles(tenmokuOrIron)).toEqual(['cereal-bowl', 'dinner-plate', 'espresso-cups', 'everyday-mug', 'side-plate', 'tea-bowl', 'teapot', 'wide-serving-bowl']);
    const tenmokuBowls = applyFilters(tableware, parseFilters(new URLSearchParams('filter.v.option.glaze=Tenmoku&filter.p.product_type=Bowl')));
    expect(handles(tenmokuBowls)).toEqual(['tea-bowl']);
  });

  it('matches a product when any variant is inside the price range', () => {
    const under35 = applyFilters(tableware, parseFilters(new URLSearchParams('filter.v.price.lte=35')));
    expect(handles(under35)).toEqual(['side-plate']);
    // The cereal bowl is $36 alone but $132 as a set of four, so both ends find it.
    const over120 = applyFilters(tableware, parseFilters(new URLSearchParams('filter.v.price.gte=120')));
    expect(handles(over120)).toEqual(['cereal-bowl', 'teapot']);
  });

  it('builds collection.filters with counts that ignore the filter itself', () => {
    const params = new URLSearchParams('filter.p.product_type=Bowl');
    const filters = buildFilters(tableware, parseFilters(params), '/collections/tableware', params);
    const type = filters.find((filter) => filter.param_name === 'filter.p.product_type')!;
    expect(type.values.find((value) => value.value === 'Plate')?.count).toBe(2);
    expect(type.active_values.map((value) => value.value)).toEqual(['Bowl']);
    expect(type.values.find((value) => value.value === 'Bowl')?.url_to_remove).toBe('/collections/tableware');
    const glaze = filters.find((filter) => filter.param_name === 'filter.v.option.glaze')!;
    // Counted inside the three bowls: every bowl but the tea bowl comes in speckled white.
    expect(glaze.values.find((value) => value.value === 'Speckled white')?.count).toBe(2);
    expect(glaze.values.find((value) => value.value === 'Tenmoku')?.count).toBe(1);
    const price = filters.find((filter) => filter.type === 'price_range')!;
    expect(price.range_max).toBe(18500);
    const edition = filters.find((filter) => filter.param_name === 'filter.p.m.bisque.edition')!;
    expect(Object.fromEntries(edition.values.map((value) => [value.value, value.count]))).toEqual({ 'Small batch': 0, 'Studio line': 3 });
  });

  it('sorts like Shopify', () => {
    expect(sortProducts(tableware, 'price-ascending')[0].handle).toBe('side-plate');
    expect(sortProducts(tableware, 'title-descending')[0].title).toBe('Wide Serving Bowl');
  });

  it('serves filtered collection pages and section renders', async () => {
    const page = await (await get('/collections/tableware?filter.p.product_type=Plate')).text();
    expect(page).toContain('Dinner Plate');
    expect(page).not.toContain('Everyday Mug</a>');
    const section = await get('/collections/tableware?filter.v.price.lte=40&section_id=' + encodeURIComponent(sectionId(page)));
    const html = await section.text();
    expect(html.startsWith('<section id="shopify-section-template--')).toBe(true);
    expect(html).not.toContain('<html');
    expect(section.headers.get('vercel-cdn-cache-control')).toContain('s-maxage');
  });
});

function sectionId(html: string): string {
  return /id="shopify-section-(template--\d+__main)"/.exec(html)![1];
}
