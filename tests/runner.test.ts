import { describe, expect, it } from 'vitest';
import { BASE, cookieOf, get, postJson, runner, sampleVariant, store } from './helpers';

describe('rendering the theme', () => {
  it('renders the home page with every section, the demo bar and CDN caching', async () => {
    const response = await get('/');
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('vercel-cdn-cache-control')).toContain('s-maxage=3600');
    expect(html).toContain('Theme demo rendered outside Shopify');
    expect(html).toContain('https://github.com/Bibekshresstha/bisque');
    for (const section of ['hero', 'wheel-throw', 'featured-collection', 'glaze-library', 'kiln-sequence', 'image-with-text', 'workshops', 'care-guide', 'featured-journal', 'faq', 'newsletter']) {
      expect(html, section).toContain(`section-${section}`);
    }
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).not.toMatch(/Translation missing|Liquid error/);
    expect(html).toContain('rel="preload" as="image"');
    // One newsletter, from the footer group, not a second one in the home template.
    expect(html.match(/class="newsletter__form"/g)).toHaveLength(1);
    // Six glazes sit in two rows of three: a whole number, or repeat() is invalid CSS.
    expect(html).toContain('--glaze-cols: 3"');
    // Sizes keep their unit on the same line without the t filter escaping an entity.
    expect(html).not.toContain('&amp;nbsp;');
    expect(html).toContain('Mug, 10\u00a0cm tall');
    // A local face sized like the body font holds line breaks while the web fonts load.
    expect(html).toMatch(/font-family: 'Bisque body fallback';\s*src: local\('Arial'\)[^}]*size-adjust: 85\.2%/);
    expect(html).toContain(`--font-body: "Alegreya Sans", 'Bisque body fallback', sans-serif;`);
  });

  it('renders the gift card template on its own, without the theme layout', async () => {
    const response = await get('/gift_cards/demo');
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('<title>Your $75 gift card for Wedge and Wheel</title>');
    expect(html).toContain('value="WHEE L4K7 M2CN 9X3P"');
    expect(html).toContain('data-identifier="demo-gift-card"');
    expect(html).toContain('src="/vendor/shopify/vendor/qrcode.js" defer');
    expect(html).toContain('<dd>December 1, 2027</dd>');
    // Same favicon, font preloads and size-matched fallback faces as the layout, so nothing jumps.
    expect(html).toContain('rel="icon" type="image/svg+xml"');
    expect(html).toMatch(/rel="preload" as="font"/);
    expect(html).toContain("'Bisque body fallback'");
    expect(html).toMatch(/data-copy-code>/);
    // Only the demo bar is added: no header, no footer, no cart drawer.
    expect(html).toContain('Theme demo rendered outside Shopify');
    expect(html).not.toMatch(/class="header[\s"]|id="CartDrawer"/);
    expect(html).not.toMatch(/Translation missing|Liquid error/);
  });

  it('hands the scenes their profile and glaze data as valid JSON', async () => {
    const html = await (await get('/')).text();
    const blobs = [...html.matchAll(/<script type="application\/json" data-scene-data>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    expect(blobs.length).toBeGreaterThanOrEqual(3);
    for (const blob of blobs) expect(() => JSON.parse(blob)).not.toThrow();
    const kiln = blobs.map((blob) => JSON.parse(blob) as { form?: { form?: string }; glaze?: { pbr?: unknown } }).find((data) => data.glaze);
    expect(kiln?.form?.form).toBe('wheel-vase');
    expect(kiln?.glaze?.pbr).toBeTruthy();
  });

  it('renders pots with the selected variant, studio details and JSON-LD', async () => {
    const tenmoku = store.product('tea-bowl')!.variants[0];
    const html = await (await get(`/products/tea-bowl?variant=${tenmoku.id}`)).text();
    expect(html).toMatch(new RegExp(`name="id"\\s+value="${tenmoku.id}"[^>]*data-option-value="Tenmoku"[^>]*checked`));
    expect(html).toContain('Bowl, thrown by Mara Holm');
    expect(html).toContain('Cone 6, fired twice');
    expect(html).toContain('<dd>Red iron stoneware</dd>');
    expect(html).toContain('Food safe, microwave safe');
    expect(html).toContain('"@type": "Product"');
  });

  it('versions photo and model URLs by content, since the CDN caches them for a year', async () => {
    const html = await (await get('/products/tea-bowl')).text();
    expect(html).toMatch(/\/cdn\/images\/tea-bowl--tenmoku-1200\.webp\?v=[0-9a-f]{10}/);
    expect(html).toMatch(/\/cdn\/models\/tea-bowl\.glb\?v=[0-9a-f]{10}/);
    expect(html).not.toMatch(/\/cdn\/images\/[a-z0-9-]+\.webp["\s]/);
  });

  it('prints image URLs like Shopify: protocol-relative on the CDN host, so https: + image_url is a real URL', async () => {
    const host = new URL(BASE).host;
    const html = await (await get('/products/bud-vase')).text();
    const og = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(og.startsWith(`https://${host}/`), og).toBe(true);
    expect(og).toMatch(/\/cdn\/images\/bud-vase--[a-z-]+-1200\.webp\?v=[0-9a-f]{10}$/);
    expect(html).not.toContain('https:/cdn');
    // srcset candidates and the preload carry the same host.
    const srcset = /srcset="([^"]+)"/.exec(html)?.[1] ?? '';
    for (const candidate of srcset.split(', ')) expect(candidate.startsWith(`//${host}/cdn/images/`), candidate).toBe(true);
    expect(html).toMatch(new RegExp(`<link rel="preload" as="image" href="//${host.replace('.', '\\.')}/cdn/images/[^"]+" imagesrcset="//`));
    // The JSON endpoints print absolute URLs of files that exist (the pre-sized WebP, not the .jpg original).
    const product = (await (await get('/products/bud-vase.js')).json()) as { featured_image: string; variants: Array<{ featured_image: { src: string } }> };
    expect(product.featured_image).toMatch(new RegExp(`^//${host}/cdn/images/bud-vase--[a-z-]+-1440\\.webp\\?v=`));
    expect(product.variants[0].featured_image.src.startsWith(`https://${host}/cdn/images/`)).toBe(true);
    const added = (await (await postJson('/cart/add.js', { id: sampleVariant('bud-vase'), quantity: 1 })).json()) as { image: string };
    expect(added.image).toMatch(new RegExp(`^https://${host}/cdn/images/[a-z0-9-]+\\.webp\\?v=`));
  });

  it('features a second piece on home with its 3D model and a poster from the CDN', async () => {
    const host = new URL(BASE).host;
    const html = await (await get('/')).text();
    const section = html.slice(html.indexOf('section-featured-product'));
    expect(section).toContain('Footed Planter');
    const viewer = /<model-viewer [^>]*>/.exec(section)?.[0] ?? '';
    expect(viewer).toMatch(/src="\/cdn\/models\/footed-planter\.glb\?v=[0-9a-f]{10}"/);
    expect(viewer).toMatch(new RegExp(`poster="//${host}/cdn/images/footed-planter--[a-z-]+-960\\.webp\\?v=[0-9a-f]{10}"`));
  });

  it('shows per-variant sizes on the footed planter', async () => {
    const html = await (await get('/products/footed-planter')).text();
    expect(html).toContain('data-spec="height"');
    expect(html).toContain('data-drawing-for=');
    expect(html).not.toContain('Food safe');
  });

  it('renders the wheel class as a class, not a pot', async () => {
    const html = await (await get('/products/intro-to-the-wheel')).text();
    expect(html).toContain('Wheel class with Teo Varga');
    expect(html).toContain('<h2 class="product__subhead">The class</h2>');
    expect(html).toContain('3 hours');
    expect(html).toContain('Complete beginners');
    expect(html).not.toContain('thrown by');
    expect(html).not.toContain('Cone 6, fired twice');
  });

  it('marks one-of-a-kind pieces', async () => {
    const html = await (await get('/products/moon-jar-no-7')).text();
    expect(html).toContain('One of a kind, there is only this one');
  });

  it('renders form classes like Shopify: a class parameter replaces the default', async () => {
    const contact = await (await get('/pages/contact')).text();
    expect(contact).toMatch(/<form[^>]*id="ContactForm"[^>]*class="contact-form"/);
    expect(contact).toMatch(/<form[^>]*id="Newsletter-[^"]*"[^>]*class="newsletter__form"/);
    const product = await (await get('/products/tea-bowl')).text();
    expect(product).toMatch(/<form[^>]*class="shopify-product-form"/);
  });

  it('renders every template without Liquid errors or missing translations', async () => {
    const paths = ['/collections/all', '/collections/vases', '/collections', '/pages/about', '/pages/care', '/blogs/journal', '/blogs/journal/two-firings', '/cart', '/search?q=celadon', '/gift_cards/demo'];
    for (const path of paths) {
      const response = await get(path);
      if (response.status === 404 && path.startsWith('/gift_cards')) continue;
      const html = await response.text();
      expect(response.status, path).toBe(200);
      expect(html, path).not.toMatch(/Translation missing|Liquid error/);
      expect(html.match(/<h1[\s>]/g), path).toHaveLength(1);
    }
  });

  it('says an empty cart is empty once', async () => {
    const html = await (await get('/cart')).text();
    // The page section only: the header icon's label and the closed drawer say it too.
    const main = /<cart-items[^>]*class="cart-page"[\s\S]*?<\/cart-items>/.exec(html)![0];
    const head = /<header class="section-head">[\s\S]*?<\/header>/.exec(html.slice(html.indexOf('shopify-section-template--')))![0];
    expect(main.match(/Your cart is empty/g)).toHaveLength(1);
    expect(head).not.toContain('Your cart is empty');
  });

  it('serves 404s with the 404 template', async () => {
    const response = await get('/products/not-a-pot');
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('on the shelf');
  });

  it('answers the Section Rendering API with several sections as JSON', async () => {
    const response = await get('/?sections=cart-icon-bubble,predictive-search,nope');
    const json = (await response.json()) as Record<string, string | null>;
    expect(json['cart-icon-bubble']).toContain('shopify-section-cart-icon-bubble');
    expect(json.nope).toBeNull();
  });

  it('renders cart sections with the real cart, privately', async () => {
    const added = await postJson('/cart/add.js', { id: sampleVariant('bud-vase'), quantity: 1 });
    const response = await get('/?sections=cart-drawer', cookieOf(added));
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(((await response.json()) as Record<string, string>)['cart-drawer']).toContain('Bud Vase');
    const page = await get('/', cookieOf(added));
    expect(await page.text()).not.toContain('class="cart-count"');
  });

  it('answers a page URL asked for JSON with the resource, not the sections, as Shopify does', async () => {
    // Checked on a live store: `Accept: application/json` wins over `?sections=` on these, so a
    // theme fetch that sends it re-renders nothing. The home page still renders the sections.
    const asJson = (path: string) => runner.handle(new Request(`${BASE}${path}`, { headers: { Accept: 'application/json' } }));
    const keys = async (path: string) => Object.keys((await (await asJson(path)).json()) as object);
    expect(await keys('/products/bud-vase?sections=cart-drawer')).toEqual(['product']);
    expect(await keys('/collections/vases?sections=cart-drawer')).toEqual(['collection']);
    expect(await keys('/pages/about?sections=cart-drawer')).toEqual(['page']);
    expect(await keys('/cart?sections=cart-drawer')).toContain('items');
    expect(await keys('/?sections=cart-drawer')).toEqual(['cart-drawer']);
    // Without the header the same URL renders the sections.
    expect(Object.keys((await (await get('/products/bud-vase?sections=cart-drawer')).json()) as object)).toEqual(['cart-drawer']);
  });

  it('never lets the CDN share a sections= render, even one made without a cart', async () => {
    // The CDN keys on the URL alone: an empty-cart render cached here would be served to a
    // shopper whose cart has items, so the drawer would show the wrong cart after a reload.
    for (const path of ['/?sections=cart-drawer', '/products/bud-vase?sections=cart-drawer,cart-icon-bubble']) {
      const response = await get(path);
      expect(response.headers.get('cache-control'), path).toContain('no-store');
      expect(response.headers.get('vercel-cdn-cache-control'), path).toBeNull();
    }
    expect((await get('/products/bud-vase')).headers.get('vercel-cdn-cache-control')).toContain('s-maxage');
  });

  it('serves predictive search as a section and as JSON', async () => {
    const html = await (await get('/search/suggest?q=moon&section_id=predictive-search')).text();
    expect(html).toContain('href="/products/moon-jar-no-7"');
    expect(html).toContain('<mark class="highlight">Moon</mark>');
    const json = (await (await get('/search/suggest.json?q=bowl&resources[limit]=2')).json()) as {
      resources: { results: { products: Array<{ title: string }>; queries: Array<{ text: string }> } };
    };
    expect(json.resources.results.products).toHaveLength(2);
  });

  it('fills product recommendations in the product template context', async () => {
    const product = store.product('tea-bowl')!;
    const page = await (await get('/products/tea-bowl')).text();
    const id = /id="shopify-section-(template--\d+__related)"/.exec(page)![1];
    const html = await (await get(`/recommendations/products?product_id=${product.id}&limit=4&intent=related&section_id=${id}`)).text();
    expect(html).toContain('data-loaded');
    expect(html).not.toContain('>Tea Bowl<');
    expect(html.match(/class="card[\s"]/g)?.length ?? 0).toBeGreaterThan(0);
  });

  it('confirms newsletter sign-ups like Shopify (customer_posted)', async () => {
    const response = await runner.handle(
      new Request(`${BASE}/contact`, {
        method: 'POST',
        headers: { referer: `${BASE}/pages/about` },
        body: new URLSearchParams({ form_type: 'customer', 'contact[email]': ['reader', 'example.com'].join('@') }),
      }),
    );
    expect(response.headers.get('location')).toBe('/pages/about?customer_posted=true');
    const html = await (await get('/pages/about?customer_posted=true')).text();
    expect(html).toContain('The next letter goes out when the kiln opens');
  });

  it('gives controls one natural accessible phrase instead of hidden separators', async () => {
    const clean = (html: string) => html.replace(/\s+/g, ' ');
    const home = clean(await (await get('/')).text());
    expect(home).toContain('<span aria-hidden="true">Book</span> <span class="visually-hidden">Book Sun, Jan 17, 2027, 10:00 AM</span>');
    // US dates, like the journal: the day on one line, the time after the last comma on the next.
    expect(home).toMatch(/<span class="workshops__day">Sun, Jan 17, 2027<\/span>\s*<span class="workshops__time">10:00 AM<\/span>/);
    const listing = clean(await (await get('/collections/all')).text());
    expect(listing).toContain('<span aria-hidden="true">Add to cart</span> <span class="visually-hidden">Add to cart: Moon Jar No. 7</span>');
    const bowl = clean(await (await get('/products/tea-bowl')).text());
    expect(bowl).toMatch(/aria-describedby="([^"]+-about)"[^>]*data-option-value="Ash"[^>]*>.*?<span class="visually-hidden">Ash, Matte<\/span> <\/label><span class="visually-hidden" id="\1">Wood-ash/);
    const course = clean(await (await get('/products/intro-to-the-wheel')).text());
    expect(course).toContain('<span class="visually-hidden">Sun, Jan 17, 2027, 10:00 AM, 2 seats left</span>');
    // No hidden span that starts with a separator, which screen readers read as " , " or " : ".
    for (const html of [home, listing, bowl, course]) expect(html).not.toMatch(/class="visually-hidden">\s*[,.:;]/);
  });

  it('serves honest demo policies, lists them in the footer and links privacy by every email form', async () => {
    const response = await get('/policies/privacy-policy');
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<title>Privacy policy &ndash; Wedge &amp; Wheel</title>');
    // Shopify's own policy markup, inside the theme layout, with one h1.
    expect(html).toMatch(/<main[^>]*>\s*<div class="shopify-policy__container"><div class="shopify-policy__title"><h1>Privacy policy<\/h1>/);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain('is a demo shop');
    expect(html).toContain('takes no orders and no payments');
    expect(html).toContain('A cookie named <code>cart</code>');
    expect(html).toContain('No analytics, no advertising');
    for (const handle of ['refund-policy', 'shipping-policy', 'terms-of-service']) {
      const page = await get(`/policies/${handle}`);
      expect(page.status, handle).toBe(200);
      expect(await page.text(), handle).toContain('is a demo shop');
    }
    expect((await get('/policies/returns-forever')).status).toBe(404);

    const footer = html.slice(html.indexOf('<footer'));
    expect(footer).toMatch(/<nav class="footer__policies" aria-label="Policies">/);
    for (const [href, title] of [
      ['/policies/privacy-policy', 'Privacy policy'],
      ['/policies/refund-policy', 'Refund policy'],
      ['/policies/shipping-policy', 'Shipping policy'],
      ['/policies/terms-of-service', 'Terms of service'],
    ]) {
      expect(footer).toContain(`<a href="${href}">${title}</a>`);
    }

    const privacyLink = 'How we use your email: <a href="/policies/privacy-policy">privacy policy</a>.';
    const home = await (await get('/')).text();
    expect(home).toContain(`<p class="newsletter__note">No spam, no sharing. Unsubscribe from any letter. ${privacyLink}</p>`);
    expect(await (await get('/pages/contact')).text()).toContain(`<p class="form-privacy">${privacyLink}</p>`);
    expect(await (await get('/password')).text()).toContain(`<p class="form-privacy">${privacyLink}</p>`);
  });

  it('gives page_description as plain text, so the meta tags escape it once', async () => {
    // Shopify hands themes page_description as text: tags gone, "&amp;" already "&". The theme
    // escapes it once, so the tags read "Wedge &amp; Wheel", never "Wedge &amp;amp; Wheel".
    const metas = (html: string) =>
      [...html.matchAll(/<meta (?:name|property)="(?:description|og:description|twitter:description)" content="([^"]*)"/g)].map((match) => match[1]);
    for (const path of ['/pages/about', '/pages/demo-checkout', '/policies/privacy-policy', '/products/bud-vase', '/collections/vases', '/blogs/journal']) {
      const html = await (await get(path)).text();
      const contents = metas(html);
      expect(contents, path).toHaveLength(3);
      for (const content of contents) expect(content, path).not.toMatch(/&amp;(amp|lt|gt|quot|#?\w+);/);
    }
    const about = metas(await (await get('/pages/about')).text());
    expect(about[0]).toMatch(/^Wedge &amp; Wheel is a two-person pottery/);
    // Truncated before it is escaped, so a cut never splits an entity.
    for (const content of about) expect(content).not.toMatch(/&[a-z#0-9]*\.\.\.$/);
  });

  it('sends Check out to a page that explains the demo has no checkout', async () => {
    const response = await runner.handle(
      new Request(`${BASE}/cart`, { method: 'POST', body: new URLSearchParams({ checkout: '' }) }),
    );
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!, BASE).pathname).toBe('/pages/demo-checkout');
    const page = await get('/pages/demo-checkout');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Checkout is off in this demo');
    expect(await (await get('/robots.txt')).text()).toContain('Disallow: /pages/demo-checkout');
  });

  it('publishes a sitemap and robots.txt', async () => {
    const sitemap = await (await get('/sitemap.xml')).text();
    expect(sitemap).toContain(`${BASE}/products/moon-jar-no-7`);
    expect(sitemap).toContain(`${BASE}/collections/classes`);
    expect(sitemap).not.toContain('demo-checkout');
    expect(await (await get('/robots.txt')).text()).toContain(`Sitemap: ${BASE}/sitemap.xml`);
  });
});
