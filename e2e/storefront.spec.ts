import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const errors: string[] = [];
const cutShort = new Set<string>();
test.beforeEach(({ page }) => {
  errors.length = 0;
  cutShort.clear();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    if (/NS_BINDING_ABORTED|ERR_ABORTED|cancelled/i.test(request.failure()?.errorText ?? '')) cutShort.add(request.url());
  });
});
// Firefox prints this status (NS_BINDING_ABORTED) in a font error when a navigation cut it short.
const abortedStatus = /status=2152398850\b/;
test.afterEach(() => {
  // Firefox logs a picture or font whose download a navigation cut short as an error ("Image
  // corrupt or truncated", "downloadable font: download failed"), e.g. when a test reloads on
  // purpose. Such an error is excused only when that very request was aborted, or the error says
  // so itself; a file that is really broken or missing downloads in full (or answers 404) and
  // still counts.
  const real = errors.filter((text) => !abortedStatus.test(text) && ![...cutShort].some((url) => text.includes(url)));
  expect(real, 'console errors').toEqual([]);
});

async function openFilters(page: Page) {
  const button = page.getByRole('button', { name: /^Filter/ });
  if (await button.isVisible()) await button.click();
}

test('a shopper goes from the home page to a glaze, the cart and back', async ({ page }) => {
  await page.goto('/');
  await page.locator('.section-featured-collection').getByRole('link', { name: 'Tea Bowl' }).first().click();
  await expect(page).toHaveURL(/\/products\/tea-bowl/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tea Bowl' })).toBeVisible();

  // The glaze tiles are real radios: picking one updates the URL, the name beside the legend and the price.
  const info = page.locator('.product__info');
  await info.locator('label', { hasText: 'Ash' }).first().click();
  await expect(page).toHaveURL(/variant=\d+/);
  await expect(info.locator('input[name="id"][data-option-value="Ash"]')).toBeChecked();
  await expect(info.getByText('Ash', { exact: true }).first()).toBeVisible();

  await info.getByRole('button', { name: 'Add to cart' }).click();
  const drawer = page.locator('#CartDrawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('.cart-line')).toHaveCount(1);
  await expect(drawer.locator('.cart-line')).toContainText('Ash');

  await drawer.getByRole('button', { name: 'One more Tea Bowl' }).click();
  await expect(drawer.getByRole('spinbutton', { name: 'Quantity of Tea Bowl' })).toHaveValue('2');
  await expect(drawer.locator('.cart-total .price')).toHaveText('$128.00 USD');
  await expect(drawer.locator('.shipping-progress')).toContainText('ships free');

  // The cart page (the closed drawer holds a second copy of the lines).
  await page.goto('/cart');
  const cartPage = page.locator('.cart-page');
  await expect(cartPage.locator('.cart-line')).toHaveCount(1);
  await expect(page.locator('[data-cart-part="page-count"]')).toHaveText('2 items in your cart');
  await cartPage.getByRole('link', { name: /Remove/ }).click();
  await expect(cartPage.getByText('Your cart is empty')).toBeVisible();
  await expect(page.locator('[data-cart-part="page-count"]')).toBeEmpty();
});

test.describe('cart changes', () => {
  async function seed(page: Page, handles: string[]) {
    for (const handle of handles) {
      const product = (await (await page.request.get(`/products/${handle}.js`)).json()) as { variants: Array<{ id: number }> };
      await page.request.post('/cart/add.js', { data: { id: product.variants[0].id, quantity: 1 } });
    }
  }
  async function lines(page: Page) {
    const cart = (await (await page.request.get('/cart.js')).json()) as { items: Array<{ handle: string; quantity: number }> };
    return cart.items.map((item) => `${item.handle} x${item.quantity}`);
  }
  // Shopify builds the checkout from the cart as the Check out post leaves it (the leaving page's
  // keepalive request comes too late for it): this reads the cart the checkout was asked with,
  // from its cookie, through a request context that has no cookies of its own.
  function checkoutGets(page: Page, request: APIRequestContext) {
    const got: Array<Promise<string[]>> = [];
    page.on('request', (sent) => {
      if (!sent.isNavigationRequest() || !/\/pages\/demo-checkout/.test(sent.url())) return;
      got.push(
        sent.allHeaders().then(async (headers) => {
          const cart = (await (await request.get('/cart.js', { headers: { cookie: headers.cookie ?? '' } })).json()) as {
            items: Array<{ handle: string; quantity: number }>;
          };
          return cart.items.map((item) => `${item.handle} x${item.quantity}`);
        }),
      );
    });
    return () => Promise.all(got);
  }

  test('+ on one line, then Remove on an earlier line at once, changes the right pots', async ({ page }) => {
    await seed(page, ['tea-bowl', 'bud-vase', 'everyday-mug']);
    await page.goto('/cart');
    const cartPage = page.locator('.cart-page');
    await expect(cartPage.locator('.cart-line')).toHaveCount(3);
    // Well inside the 350 ms debounce: the + is still waiting when Remove goes out.
    await cartPage.getByRole('button', { name: 'One more Bud Vase' }).click();
    await cartPage.getByRole('link', { name: 'Remove Tea Bowl' }).click();
    await expect(cartPage.locator('.cart-line')).toHaveCount(2);
    await expect(cartPage.getByRole('spinbutton', { name: 'Quantity of Bud Vase' })).toHaveValue('2');
    await expect(cartPage.getByRole('spinbutton', { name: 'Quantity of Everyday Mug' })).toHaveValue('1');
    await expect(cartPage).not.toHaveAttribute('aria-busy');
    expect(await lines(page)).toEqual(['bud-vase x2', 'everyday-mug x1']);
  });

  test('Remove by keyboard keeps focus in the drawer: on the next line, then on the empty cart', async ({ page }) => {
    await seed(page, ['tea-bowl', 'bud-vase']);
    await page.goto('/');
    await page.locator('#CartLink').click();
    const drawer = page.locator('#CartDrawer');
    await expect(drawer.locator('.cart-line')).toHaveCount(2);
    // The last line: no line takes its place, so focus goes to the line before it.
    await drawer.getByRole('link', { name: /^Remove Bud Vase/ }).focus();
    await page.keyboard.press('Enter');
    await expect(drawer.locator('.cart-line')).toHaveCount(1);
    await expect(drawer.getByRole('link', { name: /^Remove Tea Bowl/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(drawer.getByText('Your cart is empty')).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Browse the pots' })).toBeFocused();
  });

  test('Remove on the first of two lines moves focus to the line taking its place', async ({ page }) => {
    await seed(page, ['tea-bowl', 'bud-vase']);
    await page.goto('/cart');
    const cartPage = page.locator('.cart-page');
    await expect(cartPage.locator('.cart-line')).toHaveCount(2);
    await cartPage.getByRole('link', { name: /^Remove Tea Bowl/ }).focus();
    await page.keyboard.press('Enter');
    await expect(cartPage.locator('.cart-line')).toHaveCount(1);
    await expect(cartPage.getByRole('link', { name: /^Remove Bud Vase/ })).toBeFocused();
  });

  test('a + right before View cart, Check out or leaving the page is not lost', async ({ page, request }) => {
    const got = checkoutGets(page, request);
    await page.goto('/products/bud-vase');
    await page.locator('.product__info').getByRole('button', { name: 'Add to cart' }).click();
    const drawer = page.locator('#CartDrawer');
    await expect(drawer.locator('.cart-line')).toHaveCount(1);
    await drawer.getByRole('button', { name: 'One more Bud Vase' }).click();
    await drawer.getByRole('link', { name: 'View cart' }).click();
    await expect(page).toHaveURL(/\/cart$/);
    const cartPage = page.locator('.cart-page');
    await expect(cartPage.getByRole('spinbutton', { name: 'Quantity of Bud Vase' })).toHaveValue('2');

    await cartPage.getByRole('button', { name: 'One more Bud Vase' }).click();
    await cartPage.getByRole('button', { name: 'Check out' }).click();
    await expect(page).toHaveURL(/\/pages\/demo-checkout/);
    expect(await got()).toEqual([['bud-vase x3']]);

    // Any other way out (here a typed URL) sends the waiting change with keepalive.
    await page.goto('/cart');
    await cartPage.getByRole('button', { name: 'One more Bud Vase' }).click();
    await page.goto('/collections/vases');
    await expect.poll(() => lines(page)).toEqual(['bud-vase x4']);
  });

  // The Check out post carries the amounts on screen (updates[], as Shopify's cart form does), and
  // it waits only a moment for a change the cart has not answered: it must never hang on one.
  for (const where of ['the cart page', 'the drawer'] as const) {
    test(`+ then Check out on ${where} while the cart never answers checks out the new amount @engines`, async ({ page, request }) => {
      await seed(page, ['tea-bowl']);
      await page.goto(where === 'the cart page' ? '/cart' : '/collections/vases');
      const scope = where === 'the cart page' ? page.locator('.cart-page') : page.locator('#CartDrawer');
      if (where === 'the drawer') await page.locator('#CartLink').click();
      await expect.poll(() => page.evaluate(() => Boolean(customElements.get('cart-items')))).toBe(true);
      const got = checkoutGets(page, request);
      await page.route('**/cart/change.js', () => undefined); // never answers
      await scope.getByRole('button', { name: 'One more Tea Bowl' }).click();
      await scope.getByRole('button', { name: 'Check out' }).click();
      await expect(page).toHaveURL(/\/pages\/demo-checkout/, { timeout: 8000 });
      expect(await got()).toEqual([['tea-bowl x2']]);
    });
  }

  test('Enter in an amount box saves it and stays on the cart page @engines', async ({ page }) => {
    await seed(page, ['tea-bowl']);
    await page.goto('/cart');
    await expect.poll(() => page.evaluate(() => Boolean(customElements.get('cart-items')))).toBe(true);
    const box = page.locator('.cart-page').getByRole('spinbutton', { name: 'Quantity of Tea Bowl' });
    await box.fill('3');
    await box.press('Enter');
    await expect.poll(() => lines(page)).toEqual(['tea-bowl x3']);
    await expect(page).toHaveURL(/\/cart$/);
  });

  test('+ then Close and reload keeps the new amount, even when the change lands late', async ({ page }) => {
    await page.goto('/products/bud-vase');
    await page.locator('.product__info').getByRole('button', { name: 'Add to cart' }).click();
    const drawer = page.locator('#CartDrawer');
    await expect(drawer.locator('.cart-line')).toHaveCount(1);

    // On Vercel the change sent as the page goes can reach the cart after the next page has
    // asked for its cart (another function instance answers first). Make the old page's
    // requests land never, the far end of late: its change.js waits until the reload cancels
    // it, and the keepalive request it sends while leaving goes nowhere (Playwright can't hold
    // a keepalive request, so the page's fetch drops it). The next page sends the kept change
    // through change.js too, so only the requests made before the reload are held.
    let reloading = false;
    page.on('request', (request) => {
      if (request.isNavigationRequest()) reloading = true;
    });
    await page.route('**/cart/change.js', (route) => (reloading ? route.continue() : undefined));
    await page.evaluate(() => {
      const send = window.fetch;
      window.fetch = (input, init) => (init?.keepalive ? new Promise<Response>(() => {}) : send(input, init));
    });
    await drawer.getByRole('button', { name: 'One more Bud Vase' }).click();
    await drawer.getByRole('button', { name: 'Close' }).click();
    await page.reload();
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    await page.locator('#CartLink').click();
    await expect(drawer.getByRole('spinbutton', { name: 'Quantity of Bud Vase' })).toHaveValue('2');
    await expect(page.locator('#CartLink .cart-count')).toHaveText('2');
    expect(await lines(page)).toEqual(['bud-vase x2']);
  });

  // The lines' script loads when the cart first shows; on a slow phone a tap can land first
  // (a real Firefox run: tap at 2114 ms, script at 2293 ms). It must count, not vanish.
  test.describe('before the cart script has loaded @engines', () => {
    test.beforeEach(async ({ page }) => {
      await page.route(/\/cart-items\.js/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        await route.continue();
      });
    });
    const scriptRan = (page: Page) => page.evaluate(() => Boolean(customElements.get('cart-items')));
    // Up to DOMContentLoaded only: global.js has run by then, and Firefox can hold the load event
    // for a cart-items.js import that started before it, which is the script held back here.
    const ready = { waitUntil: 'domcontentloaded' } as const;

    test('+ and - in the drawer show at once and reach the cart once it runs', async ({ page }) => {
      await seed(page, ['tea-bowl', 'bud-vase']);
      await page.goto('/', ready);
      await page.locator('#CartLink').click();
      const drawer = page.locator('#CartDrawer');
      await drawer.getByRole('button', { name: 'One more Tea Bowl' }).click();
      await drawer.getByRole('button', { name: 'One more Tea Bowl' }).click();
      await drawer.getByRole('button', { name: 'One fewer Bud Vase' }).click();
      await expect(drawer.getByRole('spinbutton', { name: 'Quantity of Tea Bowl' })).toHaveValue('3');
      expect(await scriptRan(page)).toBe(false);
      await expect.poll(() => lines(page), { timeout: 8000 }).toEqual(['tea-bowl x3']);
      await expect(drawer.locator('.cart-line')).toHaveCount(1);
      await expect(drawer.getByRole('spinbutton', { name: 'Quantity of Tea Bowl' })).toHaveValue('3');
      await expect(page.locator('#CartLink .cart-count')).toHaveText('3');
    });

    test('Remove on the cart page dims the line at once and removes it once the script runs', async ({ page }) => {
      await seed(page, ['tea-bowl', 'bud-vase']);
      await page.goto('/cart', ready);
      const cartPage = page.locator('.cart-page');
      await cartPage.getByRole('link', { name: 'Remove Tea Bowl' }).click();
      await expect(page).toHaveURL(/\/cart$/);
      await expect(cartPage.locator('.cart-line.is-removing')).toHaveCount(1);
      expect(await scriptRan(page)).toBe(false);
      await expect(cartPage.locator('.cart-line')).toHaveCount(1, { timeout: 8000 });
      expect(await lines(page)).toEqual(['bud-vase x1']);
    });

    test('a + right before leaving the page is still sent', async ({ page }) => {
      // Playwright's WebKit often drops the leaving page's pagehide work while a routed request is
      // held (about 1 in 3 runs), so the tap goes into the copy for the next page as it is made.
      await seed(page, ['tea-bowl']);
      await page.goto('/cart', ready);
      await page.locator('.cart-page').getByRole('button', { name: 'One more Tea Bowl' }).click();
      expect(await scriptRan(page)).toBe(false);
      await page.goto('/collections/vases');
      await expect.poll(() => lines(page)).toEqual(['tea-bowl x2']);
    });

    // Live, 1 run in 10: + then Check out at once, before this script ran, and checkout had the
    // old amount. The post itself carries what the shopper sees.
    test('+ then Check out at once checks out the new amount', async ({ page, request }) => {
      await seed(page, ['tea-bowl']);
      const got = checkoutGets(page, request);
      await page.goto('/cart', ready);
      const cartPage = page.locator('.cart-page');
      await cartPage.getByRole('button', { name: 'One more Tea Bowl' }).click();
      await cartPage.getByRole('button', { name: 'Check out' }).click();
      await expect(page).toHaveURL(/\/pages\/demo-checkout/);
      expect(await got()).toEqual([['tea-bowl x2']]);
    });

    test('Remove then Check out at once checks out without that pot', async ({ page, request }) => {
      await seed(page, ['tea-bowl', 'bud-vase']);
      const got = checkoutGets(page, request);
      await page.goto('/cart', ready);
      const cartPage = page.locator('.cart-page');
      await cartPage.getByRole('link', { name: 'Remove Tea Bowl' }).click();
      await cartPage.getByRole('button', { name: 'Check out' }).click();
      await expect(page).toHaveURL(/\/pages\/demo-checkout/);
      expect(await got()).toEqual([['bud-vase x1']]);
    });

    test('that + leaves no copy behind once the cart has it, so a later change stays', async ({ page }) => {
      // The next page sends the copy again: one left over would undo the − made after it.
      await seed(page, ['tea-bowl']);
      await page.goto('/cart', ready);
      const cartPage = page.locator('.cart-page');
      await cartPage.getByRole('button', { name: 'One more Tea Bowl' }).click();
      expect(await scriptRan(page)).toBe(false);
      await expect.poll(() => lines(page), { timeout: 8000 }).toEqual(['tea-bowl x2']);
      await cartPage.getByRole('button', { name: 'One fewer Tea Bowl' }).click();
      await expect.poll(() => lines(page)).toEqual(['tea-bowl x1']);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('bisque:pending-cart'))).toBeNull();
      await page.goto('/collections/vases');
      await page.waitForLoadState('networkidle');
      expect(await lines(page)).toEqual(['tea-bowl x1']);
    });
  });

  // global.js is a module: on a slow phone the cart page can show before it runs, and a tap then
  // had nothing to answer it (QA on an iPhone: + right after /cart loaded, and the amount stayed
  // 1). The inline script in the layout head catches those taps until global.js takes over.
  test.describe('before global.js has run @engines', () => {
    test.beforeEach(async ({ page }) => {
      await page.route(/\/global\.js(\?|$)/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        await route.continue().catch(() => undefined);
      });
    });
    const globalRan = (page: Page) => page.evaluate(() => Boolean(customElements.get('product-form')));
    const quantityBox = (cartPage: Locator) => cartPage.getByRole('spinbutton', { name: 'Quantity of Everyday Mug' });
    const acts = [
      ['+', (cartPage: Locator) => cartPage.getByRole('button', { name: 'One more Everyday Mug' }).click(), 3],
      ['-', (cartPage: Locator) => cartPage.getByRole('button', { name: 'One fewer Everyday Mug' }).click(), 1],
      [
        'a typed amount',
        async (cartPage: Locator) => {
          await quantityBox(cartPage).fill('4');
          await quantityBox(cartPage).press('Tab');
        },
        4,
      ],
    ] as const;

    for (const [how, act, quantity] of acts) {
      test(`${how} on the cart page shows at once, reaches the cart and stays after a reload`, async ({ page }) => {
        await seed(page, ['everyday-mug', 'everyday-mug']);
        await page.goto('/cart', { waitUntil: 'commit' });
        const cartPage = page.locator('.cart-page');
        await act(cartPage);
        await expect(quantityBox(cartPage)).toHaveValue(String(quantity));
        expect(await globalRan(page)).toBe(false);
        await expect.poll(() => lines(page), { timeout: 10_000 }).toEqual([`everyday-mug x${quantity}`]);
        await expect(page.locator('#CartLink .cart-count')).toHaveText(String(quantity));
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await page.reload();
        await expect(quantityBox(cartPage)).toHaveValue(String(quantity));
      });
    }

    test('+ then Check out at once, before global.js has run, checks out the new amount', async ({ page, request }) => {
      await seed(page, ['everyday-mug']);
      const got = checkoutGets(page, request);
      await page.goto('/cart', { waitUntil: 'commit' });
      const cartPage = page.locator('.cart-page');
      await cartPage.getByRole('button', { name: 'One more Everyday Mug' }).click();
      await cartPage.getByRole('button', { name: 'Check out' }).click();
      await expect(page).toHaveURL(/\/pages\/demo-checkout/);
      expect(await got()).toEqual([['everyday-mug x2']]);
    });

    test('+ and a reload at once, before global.js has run, keeps the new amount', async ({ page }) => {
      await seed(page, ['everyday-mug']);
      await page.goto('/cart', { waitUntil: 'commit' });
      const cartPage = page.locator('.cart-page');
      await cartPage.getByRole('button', { name: 'One more Everyday Mug' }).click();
      await expect(quantityBox(cartPage)).toHaveValue('2');
      expect(await globalRan(page)).toBe(false);
      // The tap was never sent: the next page sends the copy this tab kept of it.
      await page.reload();
      await expect(quantityBox(cartPage)).toHaveValue('2', { timeout: 10_000 });
      await expect.poll(() => lines(page), { timeout: 10_000 }).toEqual(['everyday-mug x2']);
      await expect(page.locator('#CartLink .cart-count')).toHaveText('2');
    });
  });

  // QA on live ef4d857, every browser, on a slow connection: Add to cart, + in the drawer, View
  // cart at once. The cart page was rendered before that + reached the cart, and it showed and
  // posted the old amount until cart-items.js ran: + then Check out sent 2 (not 3), Check out
  // alone sent 1 (and wrote it over the +). The carried amount must show from the first paint,
  // before any script file has arrived, and everything the shopper does next builds on it.
  test.describe('a change carried to the cart page on a slow connection @engines', () => {
    const late = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const mugBox = (scope: Locator) => scope.getByRole('spinbutton', { name: 'Quantity of Everyday Mug' });
    test.beforeEach(async ({ page }) => {
      await page.route(/\/cart-items\.js/, async (route) => {
        await late(2500);
        await route.continue().catch(() => undefined);
      });
    });

    /** Add to cart, + in the drawer, then View cart at once; the cart page is rendered with 1. */
    async function plusThenViewCart(page: Page, beforeLeaving?: () => Promise<void>) {
      await page.goto('/products/everyday-mug');
      await page.locator('.product__info').getByRole('button', { name: 'Add to cart' }).click();
      const drawer = page.locator('#CartDrawer');
      await expect(drawer.locator('.cart-line')).toHaveCount(1);
      // The + goes with keepalive as the page closes, and on a slow link it lands after the cart
      // page has been rendered. Make it land never (Playwright can't hold a keepalive request),
      // and the cart page's own change.js (global.js sends the carried + again) slow.
      await page.evaluate(() => {
        const send = window.fetch;
        window.fetch = (input, init) => (init?.keepalive ? new Promise<Response>(() => {}) : send(input, init));
      });
      await page.route('**/cart/change.js', async (route) => {
        await late(1500);
        await route.continue().catch(() => undefined);
      });
      await drawer.getByRole('button', { name: 'One more Everyday Mug' }).click();
      await expect(mugBox(drawer)).toHaveValue('2');
      await beforeLeaving?.();
      await drawer.getByRole('link', { name: 'View cart' }).click();
      await expect(page).toHaveURL(/\/cart$/);
      return page.locator('.cart-page');
    }

    test('the cart page shows it with its price and totals before any script has run, and a + adds to it', async ({ page }) => {
      const cartPage = await plusThenViewCart(page, async () => {
        await page.route(/\/global\.js(\?|$)/, async (route) => {
          await late(3000);
          await route.continue().catch(() => undefined);
        });
      });
      const globalRan = () => page.evaluate(() => Boolean(customElements.get('product-form')));
      const shipping = cartPage.locator('.shipping-progress');
      await expect(mugBox(cartPage)).toHaveValue('2');
      expect(await globalRan()).toBe(false);
      await expect(cartPage.locator('.cart-line__price')).toHaveText('$84.00');
      await expect(cartPage.locator('.cart-total .price')).toHaveText('$84.00 USD');
      await expect(page.locator('[data-cart-part="page-count"]')).toHaveText('2 items in your cart');
      await expect(page.locator('#CartLink .cart-count')).toHaveText('2');
      await expect(shipping).toContainText('$36.00 more for free shipping');
      await expect(shipping.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '70');

      await cartPage.getByRole('button', { name: 'One more Everyday Mug' }).click();
      await expect(mugBox(cartPage)).toHaveValue('3');
      await expect(cartPage.locator('.cart-total .price')).toHaveText('$126.00 USD');
      await expect(page.locator('[data-cart-part="page-count"]')).toHaveText('3 items in your cart');
      await expect(shipping).toContainText('Your order ships free');
      expect(await globalRan()).toBe(false);
      await expect.poll(() => lines(page), { timeout: 15_000 }).toEqual(['everyday-mug x3']);
      await expect(mugBox(cartPage)).toHaveValue('3');
      await expect(cartPage.locator('.cart-line__price')).toHaveText('$126.00');
    });

    test('+ then Check out at once checks out the carried amount and the +', async ({ page, request }) => {
      const got = checkoutGets(page, request);
      const cartPage = await plusThenViewCart(page);
      await cartPage.getByRole('button', { name: 'One more Everyday Mug' }).click();
      await cartPage.getByRole('button', { name: 'Check out' }).click();
      await expect(page).toHaveURL(/\/pages\/demo-checkout/, { timeout: 10_000 });
      expect(await got()).toEqual([['everyday-mug x3']]);
      // Nothing sent later writes an older amount over it.
      await page.waitForLoadState('networkidle');
      expect(await lines(page)).toEqual(['everyday-mug x3']);
    });

    test('Check out at once checks out the carried amount', async ({ page, request }) => {
      const got = checkoutGets(page, request);
      const cartPage = await plusThenViewCart(page);
      await cartPage.getByRole('button', { name: 'Check out' }).click();
      await expect(page).toHaveURL(/\/pages\/demo-checkout/, { timeout: 10_000 });
      expect(await got()).toEqual([['everyday-mug x2']]);
      await page.waitForLoadState('networkidle');
      expect(await lines(page)).toEqual(['everyday-mug x2']);
    });
  });
});

test('books a seat on a wheel class', async ({ page }) => {
  await page.goto('/products/intro-to-the-wheel');
  const info = page.locator('.product__info');
  await info.locator('label', { hasText: 'Sun, Jan 24, 2027' }).click();
  await info.getByRole('button', { name: 'Book a seat' }).click();
  const drawer = page.locator('#CartDrawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('.cart-line')).toContainText('Sun, Jan 24, 2027, 10:00 AM');
});

// On a short screen (a phone held sideways, 1366×800 at 200 % zoom) the drawer kept its footer
// fixed: the lines shrank to a 34–42 px strip and Check out sat below the bottom edge.
for (const viewport of [
  { width: 750, height: 342 },
  { width: 863, height: 360 },
  { width: 683, height: 400 },
]) {
  test.describe(`a ${viewport.width}×${viewport.height} screen`, () => {
    test.use({ viewport });

    test('scrolls the cart drawer as one panel, so every line, the amounts and Check out are reachable', async ({ page }) => {
      for (const handle of ['tea-bowl', 'bud-vase']) {
        const product = (await (await page.request.get(`/products/${handle}.js`)).json()) as { variants: Array<{ id: number }> };
        await page.request.post('/cart/add.js', { data: { id: product.variants[0].id, quantity: 1 } });
      }
      await page.goto('/');
      await page.locator('#CartLink').click();
      const drawer = page.locator('#CartDrawer');
      await expect(drawer.locator('.cart-line')).toHaveCount(2);
      // The lines are not squeezed into a scroller of their own.
      expect(await drawer.locator('.drawer__body').evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
      for (const line of await drawer.locator('.cart-line').all()) expect((await line.boundingBox())!.height).toBeGreaterThan(80);
      const remove = drawer.getByRole('link', { name: /^Remove Bud Vase/ });
      await remove.scrollIntoViewIfNeeded();
      await expect(remove).toBeInViewport({ ratio: 1 });
      const checkout = drawer.getByRole('button', { name: 'Check out' });
      await checkout.scrollIntoViewIfNeeded();
      await expect(checkout).toBeInViewport({ ratio: 1 });
      await expect(drawer.locator('.cart-total')).toBeInViewport({ ratio: 1 });
      // The head stays at the top, so Close is always there.
      await expect(drawer.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await checkout.click();
      await expect(page).toHaveURL(/demo-checkout/);
    });
  });
}

// A date with 2 seats left takes 2 bookings, not 3. As on Shopify, the cart keeps the 2 it can
// and answers 422; the toast, the drawer and the cart page all say why in Shopify's words.
test('books no more seats than a date has left', async ({ page }) => {
  const refusal = 'The maximum quantity of this item is already in your cart.';
  await page.goto('/products/intro-to-the-wheel');
  const info = page.locator('.product__info');
  await info.locator('label', { hasText: 'Sun, Jan 17, 2027' }).click();
  await expect(info.locator('[data-stock]')).toContainText('2 seats left');
  await info.getByRole('button', { name: 'Book a seat' }).click();

  const drawer = page.locator('#CartDrawer');
  const seat = 'Intro to the Wheel, Sun, Jan 17, 2027, 10:00 AM';
  const more = drawer.getByRole('button', { name: `One more ${seat}` });
  const fewer = drawer.getByRole('button', { name: `One fewer ${seat}` });
  const quantity = drawer.getByLabel(`Quantity of ${seat}`);
  const answered = (status: number) => page.waitForResponse((response) => response.url().includes('/cart/change.js') && response.status() === status);
  await expect(quantity).toHaveValue('1');
  await Promise.all([answered(200), more.click()]);
  await expect(quantity).toHaveValue('2');
  await Promise.all([answered(422), more.click()]);
  await expect(drawer.getByRole('alert')).toHaveText(refusal);
  await expect(quantity).toHaveValue('2');
  await expect(quantity).toHaveAccessibleDescription(refusal);
  // The next change clears it.
  await Promise.all([answered(200), fewer.click()]);
  await expect(drawer.getByRole('alert')).toHaveCount(0);
  await expect(quantity).toHaveValue('1');
  await Promise.all([answered(200), more.click()]);
  await expect(quantity).toHaveValue('2');
  await drawer.getByRole('button', { name: 'Close' }).click();

  // The product page: one more booking is refused with the cart's own words.
  await info.getByRole('button', { name: 'Book a seat' }).click();
  await expect(page.locator('[data-toast]')).toHaveText(refusal);
  await expect(drawer).toBeHidden();

  // The cart page.
  await page.goto('/cart');
  const cartPage = page.locator('.cart-page');
  await Promise.all([answered(422), cartPage.getByRole('button', { name: `One more ${seat}` }).click()]);
  await expect(cartPage.getByRole('alert')).toHaveText(refusal);
  await expect(cartPage.getByLabel(`Quantity of ${seat}`)).toHaveValue('2');

  // The browser reports each refused request on the console; those three are expected here.
  const refused = errors.filter((text) => /status of 422/.test(text));
  expect(refused.length).toBeLessThanOrEqual(3);
  errors.splice(0, errors.length, ...errors.filter((text) => !/status of 422/.test(text)));
});

// Asking for more than the shelf holds: the cart takes the 2 teapots there are, says why, and
// the header shows them without a reload.
test('adds the stock there is and says why', async ({ page }) => {
  await page.goto('/products/teapot');
  const info = page.locator('.product__info');
  await expect(info.locator('[data-stock]')).toContainText('2');
  await info.getByLabel('Quantity').fill('5');
  await info.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('[data-toast]')).toHaveText('Only 2 items were added to your cart due to availability.');
  await expect(page.locator('#CartLink .cart-count')).toHaveText('2');
  await expect(page.locator('#CartDrawer')).toBeHidden();
  await page.locator('#CartLink').click();
  await expect(page.locator('#CartDrawer').getByLabel('Quantity of Teapot, Tenmoku')).toHaveValue('2');
  errors.splice(0, errors.length, ...errors.filter((text) => !/status of 422/.test(text)));
});

// Tablets held upright and phones held sideways used to get the one-column page, with every
// photo stacked above the name: Add to cart sat three or four screens down.
for (const [held, viewport] of [
  ['a tablet held upright', { width: 810, height: 1080 }],
  ['a phone held sideways', { width: 844, height: 390 }],
] as const) {
  test.describe(`a product page on ${held}`, () => {
    test.use({ viewport });

    test('shows the name, price, glaze and Add to cart on the first screen, beside a one-plate strip', async ({ page }) => {
      await page.goto('/products/bud-vase');
      const info = page.locator('.product__info');
      const bar = page.locator('sticky-add');
      await expect(info.getByRole('heading', { level: 1, name: 'Bud Vase' })).toBeInViewport();
      await expect(info.locator('[data-product-price]')).toBeInViewport();
      if (viewport.height > 500) {
        await expect(info.getByRole('group', { name: /^Glaze/ })).toBeInViewport({ ratio: 1 });
        await expect(info.getByRole('button', { name: 'Add to cart' })).toBeInViewport({ ratio: 1 });
        await expect(bar).not.toHaveClass(/is-visible/);
        // The bar comes up once the buy buttons are above the screen, even after a jump past them.
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expect(bar).toHaveClass(/is-visible/);
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(bar).not.toHaveClass(/is-visible/);
      } else {
        // On a short screen the buy buttons start below it, so the sticky bar holds them.
        await expect(bar).toHaveClass(/is-visible/);
        await expect(bar.getByRole('button', { name: 'Add to cart' })).toBeInViewport({ ratio: 1 });
        await expect(bar).toContainText('Bud Vase, Celadon');
      }

      // One plate tall, with previous, next and a count; a new glaze brings its photo to the front.
      const list = page.locator('[data-gallery-list]');
      const count = page.locator('[data-gallery-count]');
      await expect(count).toHaveText('1 of 5');
      await page.getByRole('button', { name: 'Next picture' }).click();
      await expect(count).toHaveText('2 of 5');
      await expect.poll(() => list.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Previous picture' }).click();
      await page.getByRole('button', { name: 'Previous picture' }).click();
      await expect(count).toHaveText('5 of 5');
      await info.locator('label', { hasText: 'Ash' }).first().click();
      await expect(count).toHaveText('1 of 5');
      await expect.poll(() => list.evaluate((el) => el.scrollLeft)).toBe(0);
      await expect(list.locator('li').first().locator('img')).toHaveAttribute('alt', /Ash/);
      await expect(bar).toContainText('Bud Vase, Ash');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });
  });
}

type ViewerJoin = { inView: boolean; poster: string };

/**
 * Watches a plate for its 3D viewer; `joined` reports the viewer the moment it joins the page,
 * measured in the page. The model's first frame can hold the page for seconds on a computer
 * without a graphics chip (CI), and a check that has to wait for the page then runs out.
 */
async function watchForViewer(page: Page, plate: Locator) {
  let report!: (seen: ViewerJoin) => void;
  const joined = new Promise<ViewerJoin>((resolve) => (report = resolve));
  await page.exposeFunction('reportViewer', (seen: ViewerJoin) => report(seen));
  await plate.evaluate((el) => {
    new MutationObserver((_, observer) => {
      const viewer = el.querySelector(':scope > model-viewer');
      if (!viewer) return;
      observer.disconnect();
      const box = el.getBoundingClientRect();
      const seen = { inView: box.top >= 0 && box.bottom <= innerHeight + 1, poster: viewer.getAttribute('poster') ?? '' };
      void (window as Window & { reportViewer?: (seen: ViewerJoin) => Promise<void> }).reportViewer?.(seen);
    }).observe(el, { childList: true });
  });
  return { joined };
}

test('the 3D plate fits the screen and opens in view', async ({ page, isMobile }) => {
  // The plate was 898 px tall on a 1366 by 800 screen, and its top sat 461 px above it once opened.
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/products/bud-vase');
  const plate = page.locator('.product__plate-item--model .product__plate');
  const turn = plate.getByRole('button', { name: 'Turn it in 3D' });
  await turn.scrollIntoViewIfNeeded();
  const fits = () =>
    plate.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return { tall: box.height <= innerHeight * 0.85 + 1, inView: box.top >= 0 && box.bottom <= innerHeight + 1 };
    });
  expect((await fits()).tall).toBe(true);
  // The model's first frame can hold the page for seconds on a computer without a graphics chip
  // (CI). It started mid-scroll and froze the plate half in view, so the viewer now waits for
  // the scroll to finish: the plate is all in view by the time the viewer joins it.
  const watch = await watchForViewer(page, plate);
  await turn.click();
  expect((await watch.joined).inView).toBe(true);
});

test('the model plate and its poster follow the glaze', async ({ page }) => {
  // The poster stayed Celadon after picking Ash, so Celadon flashed before the Ash model loaded.
  await page.goto('/products/bud-vase');
  const info = page.locator('.product__info');
  const plate = page.locator('.product__plate-item--model .product__plate');
  const templatePoster = () =>
    plate.evaluate((el) => el.querySelector('template')?.content.querySelector('model-viewer')?.getAttribute('poster') ?? '');
  expect(await templatePoster()).toMatch(/bud-vase--celadon/);
  await info.locator('label', { hasText: 'Ash' }).first().click();
  await expect(plate.locator(':scope > img')).toHaveAttribute('src', /bud-vase--ash/);
  await expect(plate.locator(':scope > img')).toHaveAttribute('alt', /Ash/);
  expect(await templatePoster()).toMatch(/bud-vase--ash-960\.webp/);

  await plate.scrollIntoViewIfNeeded();
  const watch = await watchForViewer(page, plate);
  await plate.getByRole('button', { name: 'Turn it in 3D' }).click();
  expect((await watch.joined).poster).toMatch(/bud-vase--ash/);
  const viewer = plate.locator('model-viewer');
  await info.locator('label', { hasText: 'Tenmoku' }).first().click();
  await expect(viewer).toHaveAttribute('poster', /bud-vase--tenmoku/);
});

/** Whether WebGL draws on the processor (SwiftShader on CI), where a model's first frames hold
    the page for seconds. With a graphics chip focus is on the model within a second. */
async function drawsInSoftware(page: Page) {
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  });
  return /swiftshader|llvmpipe|softpipe|software/i.test(renderer);
}

/** An element's focus ring as the page draws it: style, width, colour and offset. */
const ringOf = (target: Locator) =>
  target.evaluate((el) => {
    const style = getComputedStyle(el);
    return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`;
  });

test.describe('Turn it in 3D from the keyboard @engines', () => {
  // The button goes once the model opens, and focus went with it to the top of the page.
  // Shopify's viewer UI also moves the viewer into a box of its own, which drops focus again.
  // Once it has focus the model draws frame after frame (model-viewer's interaction prompt wiggles
  // it), and where WebGL draws on the processor (CI) each frame holds the page: with other tests
  // drawing beside it, the key presses after it ran past 30 s. So it runs with the live 3D tests,
  // last and alone, and has more time there.
  for (const ui of ['the demo viewer', "Shopify's viewer UI"]) {
    test(`keeps focus on the model with ${ui}`, { tag: '@live-3d' }, async ({ page, browserName }) => {
      // WebKit moves to buttons and links on Tab only with Option held, as Safari does.
      const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
      await page.goto('/products/bud-vase');
      const software = await drawsInSoftware(page);
      test.slow(software, 'WebGL draws on the processor here');
      const modelWait = software ? 45_000 : 10_000;
      const plate = page.locator('.product__plate-item--model .product__plate');
      const turn = plate.getByRole('button', { name: 'Turn it in 3D' });
      await expect(turn).toBeVisible();
      if (ui !== 'the demo viewer') {
        await page.evaluate(() => {
          const shopify = (window as unknown as { Shopify: { ModelViewerUI: unknown } }).Shopify;
          shopify.ModelViewerUI = function (viewer: HTMLElement) {
            const box = document.createElement('div');
            box.className = 'shopify-model-viewer-ui';
            viewer.before(box);
            box.append(viewer);
            box.insertAdjacentHTML('beforeend', '<button type="button" hidden>Play 3D Viewer</button><button type="button">Zoom In</button>');
          };
        });
      }
      // A keyboard user tabs from the top of the page: the button comes right after the header
      // (9 presses on a phone, 14 on a desktop).
      let presses = 0;
      while (presses < 30 && !(await turn.evaluate((el) => el === document.activeElement))) {
        await page.keyboard.press(tab);
        presses += 1;
      }
      await expect(turn, `Tab reaches Turn it in 3D (${presses} presses)`).toBeFocused();
      const themeRing = await ringOf(turn);
      expect(themeRing).toMatch(/^solid 2px /);
      await page.evaluate(() => {
        const state = window as Window & { focusDrops?: number };
        state.focusDrops = 0;
        setInterval(() => {
          if (document.activeElement === document.body) state.focusDrops! += 1;
        }, 10);
      });
      await page.keyboard.press('Enter');

      // Focus waits on the plate while the model loads, then moves to the model itself: the
      // canvas that the arrow keys turn.
      const focusedCanvas = () =>
        page.evaluate(() => {
          const active = document.activeElement;
          return active?.closest('.product__plate') ? (active.shadowRoot?.activeElement?.getAttribute('aria-label') ?? active.tagName) : (active?.tagName ?? 'none');
        });
      await expect.poll(focusedCanvas, { timeout: modelWait }).toMatch(/Bud Vase/);
      expect(await page.evaluate(() => (window as Window & { focusDrops?: number }).focusDrops)).toBe(0);
      // The viewer's own focus line is a faint 1 px line inside it; the plate wears the theme's
      // ring, the one the button had.
      await expect.poll(() => ringOf(plate), { timeout: modelWait }).toBe(themeRing);
      // The canvas stays in the Tab order, and the ring goes and comes back with the focus.
      await page.keyboard.press(tab);
      await expect.poll(() => ringOf(plate), { timeout: modelWait }).not.toBe(themeRing);
      await page.keyboard.press(`Shift+${tab}`);
      await expect.poll(focusedCanvas, { timeout: modelWait }).toMatch(/Bud Vase/);
      await expect.poll(() => ringOf(plate), { timeout: modelWait }).toBe(themeRing);
    });
  }
});

test.describe('Turn it in 3D with the mouse @engines', () => {
  // The plate's ring is for the keyboard: a click opens the model, and clicks on it, with none.
  test('opens the model without a focus ring', { tag: '@live-3d' }, async ({ page, browserName }) => {
    await page.goto('/products/bud-vase');
    const software = await drawsInSoftware(page);
    test.slow(software, 'WebGL draws on the processor here');
    const modelWait = software ? 45_000 : 10_000;
    const plate = page.locator('.product__plate-item--model .product__plate');
    await plate.scrollIntoViewIfNeeded();
    await plate.getByRole('button', { name: 'Turn it in 3D' }).click();
    const viewer = plate.locator('model-viewer');
    const modelHasFocus = () => viewer.evaluate((el) => el.shadowRoot?.activeElement?.classList.contains('userInput') ?? false);
    // Safari and WebKit don't focus a clicked button, so focus stays where it was; the others
    // pass it on to the model once it has loaded.
    if (browserName === 'webkit') {
      await expect.poll(() => viewer.evaluate((el) => (el as HTMLElement & { loaded?: boolean }).loaded ?? false), { timeout: modelWait }).toBe(true);
    } else {
      await expect.poll(modelHasFocus, { timeout: modelWait }).toBe(true);
    }
    expect(await ringOf(plate)).toMatch(/^none /);
    await viewer.click();
    await expect.poll(modelHasFocus, { timeout: modelWait }).toBe(true);
    expect(await ringOf(plate)).toMatch(/^none /);
  });
});

test('without WebGL the photo stays and a note replaces Turn it in 3D', async ({ page }) => {
  // The viewer used to open as an empty beige tile and log "Error creating WebGL context".
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error -- narrowing the overloads is not the point of this stub
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : getContext.call(this, type, ...rest);
    };
  });
  await page.goto('/products/bud-vase');
  const plate = page.locator('.product__plate-item--model .product__plate');
  await plate.scrollIntoViewIfNeeded();
  await expect(plate.getByText("3D isn't available on this device")).toBeVisible();
  await expect(plate.locator('img')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn it in 3D' })).toHaveCount(0);
  // The photo said "Bud Vase, 3D model", so a screen reader announced a model that isn't there.
  // It describes the photo instead, the glaze that is picked, as the other plates do.
  await expect(plate.locator(':scope > img')).toHaveAttribute('alt', 'Bud Vase in Celadon glaze');
  await page.locator('.product__info label', { hasText: 'Ash' }).first().click();
  await expect(plate.locator(':scope > img')).toHaveAttribute('alt', 'Bud Vase in Ash glaze');

  await page.goto('/');
  const planter = page.locator('.section-featured-product').filter({ hasText: 'Footed Planter' });
  await planter.scrollIntoViewIfNeeded();
  // One note on the lead plate; the model's own plate waits out of sight behind it.
  await expect(planter.getByText("3D isn't available on this device").filter({ visible: true })).toHaveCount(1);
  await expect(planter.getByRole('button', { name: 'Turn it in 3D' })).toHaveCount(0);
  await expect(planter.locator('.product__plate-item--model img')).toHaveAttribute('alt', /^Footed Planter in [\w ]+ glaze$/);
  expect(await page.locator('model-viewer').count()).toBe(0);
});

test('filters tableware by price with the range slider', async ({ page, isMobile }) => {
  await page.goto('/collections/tableware');
  await openFilters(page);
  const range = page.locator('price-range[data-ready]').first();
  await expect(range).toBeVisible();
  const max = range.getByRole('slider', { name: 'Highest price' });
  const label = range.locator('[data-tag="hi"]');
  await expect(label).toHaveText('$185');

  if (isMobile) {
    // Touch drags can't be scripted; the keyboard path is the same native range input.
    await max.focus();
    // 80 of the 200 steps: the track is square-scaled, so this lands near $65.
    for (let i = 0; i < 80; i += 1) await max.press('ArrowLeft');
    expect(await label.textContent()).not.toBe('$185');
  } else {
    // Drag the top thumb left; its price label follows it while dragging.
    const box = (await range.locator('.price-range__slider').boundingBox())!;
    await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
    await page.mouse.down();
    // The track is square-scaled (cheap pieces get more room): 60% across is about $65.
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 8 });
    expect(await label.textContent()).not.toBe('$185');
    await page.mouse.up();
  }

  await expect(page).toHaveURL(/filter\.v\.price\.lte=/);
  const value = Number(new URL(page.url()).searchParams.get('filter.v.price.lte'));
  expect(value).toBeGreaterThan(40);
  expect(value).toBeLessThan(100);
  await expect(max).toHaveAttribute('aria-valuetext', /^\$\d/);
  // Some tableware is left, but not all ten pieces (the teapot and the set of four bowls cost more).
  const count = page.getByRole('status').filter({ hasText: /Showing \d+ products?/ });
  await expect(count).toBeVisible();
  await expect(count).not.toHaveText('Showing 10 products');
  await expect(page.locator('.chip').first()).toContainText('$0');
});

test('the glaze library and the kiln answer their pickers', async ({ page }) => {
  await page.goto('/');
  const glazes = page.locator('.section-glaze-library');
  await glazes.scrollIntoViewIfNeeded();
  await glazes.locator('label', { hasText: 'Tenmoku' }).click();
  await expect(glazes.getByRole('heading', { name: 'Tenmoku' })).toBeVisible();
  await expect(glazes.getByRole('link', { name: 'Shop pieces in Tenmoku' })).toHaveAttribute('href', /filter\.v\.option\.glaze=Tenmoku/);
  await expect(glazes.getByRole('heading', { name: 'Celadon' })).toBeHidden();

  const kiln = page.locator('.section-kiln-sequence');
  await kiln.scrollIntoViewIfNeeded();
  await kiln.locator('label', { hasText: 'Bisque' }).click();
  await expect(kiln.locator('input[value="bisque"]')).toBeChecked();
  await expect(kiln.locator('.kiln__detail').nth(1)).toBeVisible();
  await expect(kiln.locator('.kiln__detail').first()).toBeHidden();
});

test('predictive search suggests pots as you type', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Search the shop' }).click();
  const input = page.getByRole('combobox', { name: 'Search' });
  await expect(input).toBeFocused();
  await input.pressSequentially('moon', { delay: 40 });
  const results = page.locator('#PredictiveResults');
  await expect(results.getByText('Moon Jar No. 7')).toBeVisible();
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  await input.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', /PredictiveOption-/);
});

test('cached pages pick up the cart from the cookie', async ({ page }) => {
  await page.goto('/products/bud-vase');
  await page.locator('.product__info').getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('#CartDrawer .cart-line')).toHaveCount(1);
  // Like a shopper, let the page settle before leaving: WebKit logs module scripts
  // that a navigation cuts off mid-download, which no page can catch.
  await page.waitForLoadState('networkidle');
  await page.goto('/collections/vases');
  await expect(page.locator('.header .cart-count')).toHaveText('1');
  await page.locator('#CartLink').click();
  await expect(page.locator('#CartDrawer').getByRole('link', { name: 'Bud Vase', exact: true })).toBeVisible();
});

test('the featured planter turns in 3D in the glaze the shopper picked', async ({ page }) => {
  await page.goto('/');
  const planter = page.locator('.section-featured-product').filter({ hasText: 'Footed Planter' });
  await planter.scrollIntoViewIfNeeded();
  await planter.locator('label', { hasText: 'Iron red' }).click();
  await expect(planter.locator('input[data-option-value="Iron red"]')).toBeChecked();
  // A featured product leaves the home page URL alone.
  expect(new URL(page.url()).search).toBe('');

  // The model opens already in the picked glaze, then follows the picker.
  await planter.getByRole('button', { name: 'Turn it in 3D' }).click();
  const viewer = planter.locator('model-viewer');
  type Viewer = HTMLElement & { loaded: boolean; variantName: string | null };
  await expect.poll(() => viewer.evaluate((el: Viewer) => el.loaded && el.variantName), { timeout: 15_000 }).toBe('Iron red');
  await planter.locator('label', { hasText: 'Unglazed' }).click();
  await expect.poll(() => viewer.evaluate((el: Viewer) => el.variantName)).toBe('Unglazed');

  await planter.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('#CartDrawer .cart-line')).toContainText('Unglazed');
});

test('the gift card demo shows the code, copies it and stands in for the QR code', async ({ page, context, browserName }) => {
  await page.goto('/gift_cards/demo');
  await expect(page.getByRole('heading', { level: 1, name: '$75.00' })).toBeVisible();
  await expect(page.getByLabel('Gift card code')).toHaveValue('WHEE L4K7 M2CN 9X3P');
  await expect(page.locator('#GiftCardQr [role="img"]')).toBeVisible();
  // The whole code fits in its box, phone or desktop, and the page never scrolls sideways.
  expect(await page.getByLabel('Gift card code').evaluate((input: HTMLInputElement) => input.scrollWidth <= input.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy code' }).click();
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('WHEE L4K7 M2CN 9X3P');
});

test('every control is at least 24 by 24 px (WCAG 2.5.8)', async ({ page }) => {
  // Links inside a sentence are exempt; a visually hidden radio or checkbox is measured by its label.
  const smallTargets = () =>
    page.evaluate(() => {
      const small: string[] = [];
      const controls = 'a[href], button, select, textarea, input:not([type=hidden]), summary, label';
      for (const el of document.querySelectorAll<HTMLElement>(controls)) {
        if (el instanceof HTMLLabelElement && !el.control?.matches('[type=radio], [type=checkbox]')) continue;
        if (el.matches('[type=radio], [type=checkbox]') && el.getBoundingClientRect().width <= 1) continue;
        if (el.closest('[hidden], [inert], dialog:not([open])')) continue;
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        if (box.width >= 24 && box.height >= 24) continue;
        const parent = el.parentElement!;
        const inSentence = el.tagName === 'A' && getComputedStyle(el).display === 'inline' && /^(P|LI|SPAN|DD|TD)$/.test(parent.tagName) && parent.textContent!.trim().length > el.textContent!.trim().length + 2;
        if (!inSentence) small.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
      return small;
    });
  for (const path of ['/', '/collections/tableware?page=2', '/search?q=bowl', '/cart', '/gift_cards/demo', '/products/cereal-bowl']) {
    await page.goto(path);
    expect(await smallTargets(), path).toEqual([]);
  }
  await page.locator('.product__info').getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('#CartDrawer .cart-line')).toHaveCount(1);
  expect(await smallTargets(), 'cart drawer').toEqual([]);
  await page.locator('#CartDrawer [data-close-dialog]').click();
  await page.goto('/collections/tableware');
  await openFilters(page);
  expect(await smallTargets(), 'filters').toEqual([]);
});

/** Headless Chromium, here and on CI, draws WebGL with SwiftShader on the processor, and the scenes
    keep their posters on a software renderer. This names the renderer the page sees, so each
    path runs on any machine: a graphics chip, or the software renderer (CI's, by name). */
async function nameTheRenderer(page: Page, kind: 'gpu' | 'software') {
  await page.addInitScript((kind) => {
    const name = kind === 'gpu' ? 'ANGLE (Test, Test GPU)' : 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)';
    const UNMASKED_RENDERER_WEBGL = 0x9246;
    const getParameter = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (this: WebGL2RenderingContext, parameter: number) {
      return parameter === UNMASKED_RENDERER_WEBGL ? name : getParameter.call(this, parameter);
    };
  }, kind);
}

// Firefox cancels a module still downloading as soon as a link is followed, and only fires
// pagehide once the next page answers; it used to log 'error loading dynamically imported module'
// when a shopper left the home page before scrolling. Here the download fails just as Firefox's
// does. The browser's own network line is not the theme's error.
test.describe('a 3D module whose download fails', () => {
  const scenes = /\/bisque-scenes\.js/;
  const theThemesErrors = () => errors.splice(0, errors.length, ...errors.filter((text) => !/Failed to load resource/.test(text)));
  test.beforeEach(async ({ page }) => {
    await page.route(scenes, (route) => route.abort('failed'));
  });

  // The wheel plate starts its download once it is 400 px from the screen.
  const nearTheWheel = (page: Page) => page.locator('pot-scene.throw__plate').evaluate((plate) => window.scrollBy(0, plate.getBoundingClientRect().top - window.innerHeight - 200));

  test('stays silent when the shopper is leaving the page', async ({ page }) => {
    await page.goto('/');
    const failed = page.waitForEvent('requestfailed', (request) => scenes.test(request.url()));
    await nearTheWheel(page);
    await failed;
    await page.goto('/collections/vases');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    theThemesErrors();
  });

  test('is still reported when the shopper stays', async ({ page }) => {
    await page.goto('/');
    await nearTheWheel(page);
    await expect.poll(() => errors.some((text) => /dynamically imported module|bisque-scenes/.test(text)), { timeout: 8000 }).toBe(true);
    errors.splice(0, errors.length, ...errors.filter((text) => !/dynamically imported module|bisque-scenes/.test(text)));
    theThemesErrors();
  });
});

test.describe('the 3D scenes', () => {
  test('come alive over their posters when motion is allowed and a graphics chip draws them', { tag: '@live-3d' }, async ({ page }) => {
    // The chip is only a name here: the software renderer really draws, slowly.
    test.slow();
    await nameTheRenderer(page, 'gpu');
    await page.goto('/');
    for (const plate of ['.throw__plate', '.glazes__plate', '.kiln__plate']) {
      const scene = page.locator(`pot-scene${plate}`);
      await scene.scrollIntoViewIfNeeded();
      await expect(scene.locator('canvas')).toHaveCount(1, { timeout: 15_000 });
    }
    // The live pots follow their pickers (a new glaze climbs the pot, the kiln cools to bisque)
    // without an error. Clicked in the page: the swap is what is tested, not the label.
    for (const radio of ['.section-glaze-library input[value="tenmoku"]', '.section-kiln-sequence input[value="bisque"]']) {
      await page.locator(radio).evaluate((input: HTMLInputElement) => input.click());
    }
    await page.waitForTimeout(500);
  });

  test('stay on their posters with reduced motion, and the wheel steps still change the picture', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto('/');
    const plate = page.locator('pot-scene.throw__plate');
    await plate.scrollIntoViewIfNeeded();
    const steps = page.locator('.throw__step');
    await steps.nth(3).scrollIntoViewIfNeeded();
    await expect(plate.locator('.throw__poster.is-active')).toHaveCount(1);
    await expect(plate.locator('.throw__poster').first()).not.toHaveClass(/is-active/);
    await page.waitForTimeout(500);
    expect(await page.locator('pot-scene canvas').count()).toBe(0);
    await context.close();
  });

  const postersOnly: [string, (page: Page) => Promise<unknown>][] = [
    [
      'without WebGL',
      (page) =>
        page.addInitScript(() => {
          const getContext = HTMLCanvasElement.prototype.getContext;
          // @ts-expect-error -- narrowing the overloads is not the point of this stub
          HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
            return type.startsWith('webgl') ? null : getContext.call(this, type, ...rest);
          };
        }),
    ],
    // A turning pot drawn on the processor would starve scrolling and taps for the whole page.
    ['on a software renderer', (page) => nameTheRenderer(page, 'software')],
  ];
  for (const [where, setUp] of postersOnly) {
    test(`stay on their posters ${where} and never load three.js`, async ({ page }) => {
      await setUp(page);
      const three: string[] = [];
      page.on('request', (request) => {
        if (/vendor-three/.test(request.url())) three.push(request.url());
      });
      await page.goto('/');
      for (const plate of ['.throw__plate', '.glazes__plate', '.kiln__plate']) {
        await page.locator(`pot-scene${plate}`).scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(800);
      expect(await page.locator('pot-scene canvas').count()).toBe(0);
      await expect(page.locator('pot-scene.kiln__plate img').first()).toBeVisible();
      expect(three).toEqual([]);
    });
  }
});
