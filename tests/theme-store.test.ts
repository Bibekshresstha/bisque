import { describe, expect, it } from 'vitest';
import { loadThemeFromDisk } from '../src/runner/disk';
import { Runner } from '../src/runner/runner';
import { BASE, get, store } from './helpers';

/** The home template with a featured product section in front, as a merchant would add it. */
function runnerWithFeaturedProduct(handle: string) {
  const bundle = loadThemeFromDisk();
  const index = JSON.parse(bundle.files['templates/index.json']) as { sections: Record<string, unknown>; order: string[] };
  index.sections.featured = {
    type: 'featured-product',
    settings: { product: handle },
    blocks: {
      title: { type: 'title' },
      price: { type: 'price' },
      picker: { type: 'variant_picker' },
      buy: { type: 'buy_buttons', settings: { show_dynamic_checkout: true } },
      code: { type: 'custom_liquid', settings: { custom_liquid: '<p id="custom-check">Fired at cone 10</p>' } },
      link: { type: 'details_link' },
    },
    block_order: ['title', 'price', 'picker', 'buy', 'code', 'link'],
  };
  index.order = ['featured', ...index.order];
  const files = { ...bundle.files, 'templates/index.json': JSON.stringify(index) };
  return new Runner({ bundle: { ...bundle, files }, store, site: BASE });
}

/** The HTML of one home page section, by its key in templates/index.json. */
function section(html: string, key: string): string {
  const start = html.search(new RegExp(`id="shopify-section-template--\\d+__${key}"`));
  expect(start, `section ${key}`).toBeGreaterThan(-1);
  const next = html.indexOf('id="shopify-section-', start + 1);
  return html.slice(start, next === -1 ? undefined : next);
}

describe('Theme Store requirements', () => {
  it('has a featured product section with the picker, the buy buttons and Custom Liquid', async () => {
    const product = store.product('cereal-bowl')!;
    const html = await (await runnerWithFeaturedProduct('cereal-bowl').handle(new Request(`${BASE}/`))).text();
    expect(html).not.toMatch(/Translation missing|Liquid error/);
    expect(html).toContain('section-featured-product');
    expect(html).toContain(`<a href="/products/cereal-bowl" class="product__title-link">${product.title}</a>`);
    expect(html).toMatch(/<form[^>]+id="FeaturedProductForm-[^"]+"/);
    // Glaze and Set radios, and the page URL left alone when they change.
    expect(html).toContain('data-update-url="false"');
    expect(html.match(/name="template--\d+__featured-option-\d"/g)?.length).toBeGreaterThan(2);
    expect(html).toContain('class="product__dynamic-checkout"');
    expect(html).toContain('<p id="custom-check">Fired at cone 10</p>');
    expect(html).toContain('View full details');
    // Still one h1 on the page: the featured title is an h2.
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    // Only the main product form feeds the sticky add bar.
    expect(html).not.toContain('data-sticky-source');
  });

  it('shows an onboarding title when no product is chosen', async () => {
    const html = section(await (await runnerWithFeaturedProduct('').handle(new Request(`${BASE}/`))).text(), 'featured');
    expect(html).toContain('section-featured-product');
    expect(html).toContain('Your piece’s name');
    expect(html).not.toMatch(/Liquid error|FeaturedProductForm|View full details/);
  });

  it('features the planter on the home page, with its 3D model, AR and description', async () => {
    const planter = store.product('footed-planter')!;
    const html = section(await (await get('/')).text(), 'planter');
    expect(html).toContain('section-featured-product');
    expect(html).toContain(`class="product__title-link">${planter.title}</a>`);
    expect(html).toContain('A planter on a tall thrown foot');
    expect(html).toMatch(/<form[^>]+id="FeaturedProductForm-[^"]+"/);
    expect(html).toContain('class="product__dynamic-checkout"');
    // The poster comes first; the button swaps the model into the lead plate.
    expect(html).toMatch(/data-model-lead="\d+" hidden/);
    expect(html).toMatch(/<template data-model-template>\s*<model-viewer/);
    expect(html).toMatch(/<button[^>]+data-shopify-xr[^>]+data-shopify-model3d-id="\d+"/);
    const models = JSON.parse(/<script type="application\/json" data-product-models>([\s\S]*?)<\/script>/.exec(html)![1]) as {
      media_type: string;
      preview_image: { src: string };
    }[];
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((model) => model.media_type === 'model')).toBe(true);
    // The preview is a file the demo serves (the full-size WebP), not the .jpg original it was made from.
    for (const model of models) expect(model.preview_image.src).toMatch(/^\/cdn\/images\/[a-z0-9-]+-\d+\.webp\?v=/);
  });

  it('puts accelerated checkout buttons on the cart page and in the cart drawer, gated on the shop', async () => {
    const files = loadThemeFromDisk().files;
    const gated = /\{%-? if additional_checkout_buttons -?%\}\s*<div class="cart__dynamic-checkout">\{\{ content_for_additional_checkout_buttons \}\}<\/div>/;
    expect(files['sections/main-cart.liquid']).toMatch(gated);
    expect(files['sections/cart-drawer.liquid']).toMatch(gated);
    // The demo shop has no accelerated checkout, so nothing prints.
    expect(await (await get('/cart')).text()).not.toContain('cart__dynamic-checkout');
  });

  it('has a Custom Liquid section on any template', async () => {
    const response = await get('/?section_id=custom-liquid');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('section-custom-liquid');
  });

  it('puts accelerated checkout buttons in the product form', async () => {
    const html = await (await get('/products/everyday-mug')).text();
    const form = /<form[^>]+id="ProductForm-[\s\S]*?<\/form>/.exec(html)![0];
    expect(form).toContain('class="product__dynamic-checkout"');
    expect(html).toContain('data-sticky-source');
  });

  it('filters and sorts search results, keeping the terms', async () => {
    const page = await (await get('/search?q=bowl')).text();
    expect(page).toMatch(/<form class="facets__form"[^>]*>\s*<input type="hidden" name="q" value="bowl">/);
    expect(page).toContain('data-default="relevance"');
    for (const option of ['relevance', 'price-ascending', 'price-descending']) expect(page).toContain(`<option value="${option}"`);

    const titles = (html: string) => [...html.matchAll(/class="card__title[^"]*"[^>]*>\s*<a[^>]*>([^<]+)</g)].map((match) => match[1].trim());
    const cheapFirst = titles(await (await get('/search?q=bowl&sort_by=price-ascending')).text());
    const dearFirst = titles(await (await get('/search?q=bowl&sort_by=price-descending')).text());
    expect(cheapFirst.length).toBeGreaterThan(1);
    expect(dearFirst).toEqual([...cheapFirst].reverse());

    const filtered = await (await get('/search?q=bowl&filter.v.price.lte=30')).text();
    expect(titles(filtered).length).toBeLessThan(titles(page).length);
    // The chip that removes the price filter goes back to the same search.
    expect(filtered).toMatch(/href="\/search\?q=bowl[^"]*" class="chip"/);
  });

  it('says so when a search finds nothing, or when the filters leave nothing', async () => {
    const none = await (await get('/search?q=zzzz')).text();
    expect(none).toContain('Nothing matches “zzzz”');
    expect(none).not.toContain('facets__form');

    const filteredOut = await (await get('/search?q=tea+bowl&type=product&filter.v.price.lte=1')).text();
    expect(filteredOut).toContain('Nothing matches these filters.');
    expect(filteredOut).toContain('facets__form');
  });
});
