/**
 * The demo's store policies. Shopify serves a shop's policies at /policies/<handle> from what the
 * merchant writes in Settings > Policies, and themes list them through `shop.policies`. Wedge &
 * Wheel is a demo that sells nothing, so its policies say so and describe only what the demo does.
 */

export type Policy = { id: number; handle: string; title: string; body: string };

const DEMO =
  '<p>Wedge &amp; Wheel is a demo shop. It shows the Bisque Shopify theme, takes no orders and no payments, ships nothing and runs no classes. ' +
  'On a real store using this theme, the policy the merchant writes in Shopify admin (Settings &gt; Policies) appears here instead.</p>';

export const POLICIES: Policy[] = [
  {
    id: 1,
    handle: 'privacy-policy',
    title: 'Privacy policy',
    body:
      DEMO +
      '<h2>What this demo keeps</h2>' +
      '<ul>' +
      '<li>A cookie named <code>cart</code> holds the demo cart in your browser for two weeks. The demo reads it to show your cart and keeps no copy.</li>' +
      '<li>Your browser&rsquo;s local storage keeps the pieces you viewed recently and your grid or list choice on collection pages. They never leave your device.</li>' +
      '<li>The newsletter, kiln-letter and contact forms check that an email address looks complete, then say thank you. They don&rsquo;t save or send what you type.</li>' +
      '</ul>' +
      '<h2>What it doesn&rsquo;t do</h2>' +
      '<p>No analytics, no advertising, no tracking pixels and no third-party scripts. Fonts, images and 3D models are served from this site.</p>' +
      '<p>The host, Vercel, keeps standard server logs (such as IP address and the page requested) to run and protect the service.</p>',
  },
  {
    id: 2,
    handle: 'refund-policy',
    title: 'Refund policy',
    body: DEMO + '<p>Nothing is sold here, so there is nothing to return or refund. The checkout button leads to a page that explains this instead of taking payment.</p>',
  },
  {
    id: 3,
    handle: 'shipping-policy',
    title: 'Shipping policy',
    body: DEMO + '<p>No orders are taken, so nothing ships. Delivery notes and the free-shipping bar in the cart are sample content for the theme.</p>',
  },
  {
    id: 4,
    handle: 'terms-of-service',
    title: 'Terms of service',
    body:
      DEMO +
      '<p>The pieces, glazes, prices and class dates are made up to show the theme. The product photos are renders of 3D models made for this demo, not photographs of real pots.</p>',
  },
];

export function policy(handle: string): Policy | null {
  return POLICIES.find((entry) => entry.handle === handle) ?? null;
}

/** What Liquid sees: Shopify's `policy` object (body, id, title, url). */
export function policyDrop(entry: Policy) {
  return { id: entry.id, title: entry.title, body: entry.body, url: `/policies/${entry.handle}` };
}

/** The policy as plain text, for the meta description. */
export function policyText(entry: Policy): string {
  const entities: Record<string, string> = { amp: '&', gt: '>', lt: '<', rsquo: '’', quot: '"' };
  return entry.body
    .replace(/<[^>]*>/g, ' ')
    .replace(/&([a-z]+);/g, (whole, name: string) => entities[name] ?? whole)
    .replace(/\s+/g, ' ')
    .trim();
}

/** The markup Shopify puts in `content_for_layout` on a policy page (the theme styles these classes). */
export function policyHtml(entry: Policy): string {
  return (
    '<div class="shopify-policy__container">' +
    `<div class="shopify-policy__title"><h1>${entry.title}</h1></div>` +
    `<div class="shopify-policy__body"><div class="rte">${entry.body}</div></div>` +
    '</div>'
  );
}
