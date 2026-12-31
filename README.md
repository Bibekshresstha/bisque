# Bisque

**A Shopify Online Store 2.0 theme for studio potters, with the pots in real 3D: clay that rises on the wheel as you read, a glaze library that repaints a turning pot, a kiln that shows the same pot raw, bisque-fired and glazed, and Shopify's own 3D product media with AR.**

Live demo (demo store "Wedge & Wheel"): https://bisque-sthbibek.vercel.app · Download the theme: [`/bisque-theme.zip`](https://bisque-sthbibek.vercel.app/bisque-theme.zip)

![Bisque: the home page on desktop and the Tea Bowl product page on a phone](docs/bisque.webp)

The demo is the real `theme/` folder rendered outside Shopify by a small Liquid runner. The same folder installs on any Shopify store and passes Theme Check. This is a portfolio demo: Wedge & Wheel, its makers and its pots are made up, and every picture is a render of the theme's own procedural 3D models.

## What it is

- A complete theme: `layout/`, JSON templates for every storefront page plus `gift_card.liquid`, header and footer section groups, 32 sections, 21 snippets, five colour schemes (one is a dark kiln scheme), `en.default.json` with schema translations, and font and unit settings (cm or inches, ml or fl oz).
- Pottery data comes from metafields in the `bisque` namespace (clay body, cone, maker, edition, kiln firing, food, dishwasher and microwave safety, height, width, capacity, the pot's lathe profile, class length, seats and level) and from a `glaze` metaobject (name, swatch, finish, cone, description and the 3D material). Every section falls back cleanly when a product has none, so a plain product still looks right.
- One profile, three uses: a pot's outline lives in `data/forms.json` (and in the `bisque.profile` metafield). The same numbers build the GLB for Shopify's 3D media, the live scenes on the home page, and the scale drawing on the product page.
- Real OS 2.0 patterns: Section Rendering API for the cart drawer, the header count and the filters; `{% form 'product' %}`; `collection.filters` with Shopify filter URLs; predictive search through `/search/suggest`; `model_viewer_tag` and `Shopify.loadFeatures` for 3D media; Shopify-XR for AR; product recommendations through `/recommendations/products`.
- No jQuery and no storefront libraries apart from three.js. Every interactive piece is a small custom element loaded through an import map, and only when its section comes near the screen. Pickers are real radio groups that work with JavaScript switched off.
- Plain CSS: `base.css` (6.6 KB gzipped) on every page, then one stylesheet per section.

## Sections

| Section | What it does |
| --- | --- |
| Hero | The studio's pots on the plate colour, the heading and two actions. The render is the page's LCP image, preloaded |
| Throwing on the wheel | Five steps (wedge, centre, open, pull, shape) beside a plate. With motion and WebGL the clay turns and its lathe profile blends from one step to the next as you read; scroll back and it reverses. Nothing is pinned. Otherwise each step brings up its own render |
| Glaze library | A radio group of the shop's glazes from the `glaze` metaobject: swatch, finish, cone, what it does on the pot, and a link to the shop filtered by that glaze. A pot turns on the plate and the new glaze climbs it from the foot, like a dip in the bucket. Without WebGL, a photo per glaze, switched by CSS |
| Kiln sequence | The same pot raw, after the bisque firing and after the glaze firing. A change comes out of the kiln glowing and cools on the plate |
| Product information | Glaze tiles with the swatch and finish, size and class-date pickers, price, stock line ("the only one", "3 seats left"), studio details from the metafields, a scale drawing of the pot with a mug beside it for size, the 3D model with the chosen glaze, AR on phones that can place it, a sticky add bar on phones |
| Product grid | Filters (availability, price slider, glaze, edition, type), sort, chips and pagination, without reloads |
| Wheel classes | The class product's length, group size and level, then each date with the seats left and a "Book a seat" link |
| Care guide | Short care blocks (dishwasher and microwave, oven, sudden changes, the foot ring, vases, planters) with a link to the full page |
| Cart drawer, cart page | Free-shipping progress, quantity steppers, the glaze on every line |
| Search results | The same filters, sort, chips and phone drawer as the product grid, keeping the search terms |
| Featured product | One piece anywhere on a page: plate, glaze and size pickers, buy buttons, app blocks and Custom Liquid blocks; the page URL stays put |
| Predictive search | Combobox with keyboard navigation: suggestions, pots, collections, pages and journal posts |
| Also | Custom Liquid, featured collection, journal posts, image with text (with facts), FAQ (with FAQPage data), rich text, newsletter, contact form, announcement bar, recommendations, blog, article, page, collections list, 404, password, gift card |

### The 3D

- **Models.** `npm run models` turns each profile into a walled, rimmed, glTF 2.0 pot with real-world size in metres (so AR places it at true size), the studio's glazes as `KHR_materials_variants`, and clearcoat for gloss. 17 GLBs, the largest 772 KB. `scripts/check-models.ts` checks every GLB for finite numbers, face winding that agrees with the normals, degenerate triangles and the 1.5 MB budget.
- **Photos.** `npm run renders` loads the same GLBs into Blender 5 (Cycles) and renders every glaze of every pot onto the plate colour, so the photos and the 3D always agree. The theme never crops them: pictures sit on the plate colour with `object-fit: contain`.
- **Scenes.** The poster `<img>` is in the HTML and is the first paint. `bisque-scenes.js` adds a canvas over it only when the visitor allows motion, a graphics chip draws WebGL 2 and Save-Data is off. A software renderer (SwiftShader, llvmpipe, WARP) counts as no WebGL: it would draw every frame of a turning pot on the processor and starve scrolling and taps, so the posters stay. three.js (a 139 KB gzipped subset built by `npm run build:vendor`) loads by dynamic import once a scene is 400 px from the screen. Scenes render only while on screen and the tab is visible, keep the pixel ratio at 2 or less, and release the GPU on `shopify:section:unload`. With reduced motion or no WebGL the page never downloads three.js.

### The price filter

One track, two thumbs, a price under each thumb that moves with it and merges with the other label when they meet. It applies on release, keyboard steps are debounced, and each thumb is a native range input with `aria-valuetext`. Shopify's filter object gives the highest price (`range_max`) but no lowest, so the track runs from $0 on a square scale that gives the everyday pieces room.

## The demo runner

```mermaid
flowchart LR
  B[Browser] -->|pages| CDN[Vercel CDN<br/>s-maxage 1 h]
  CDN -->|miss| F[Hono function]
  B -->|/cart.js, /cart/*.js<br/>?sections=, /search/suggest| F
  B -->|/cdn/images, /cdn/models,<br/>/vendor, /fonts, zip, og.png| S[Static files on the CDN]
  F --> R[Router] --> X[Context: Liquid drops<br/>product, collection, cart, metaobjects...]
  X --> L[LiquidJS + Shopify shim<br/>tags, filters, objects]
  L --> T[theme/ bundle]
  X --> D[Catalog built from data/<br/>forms, glazes, catalog, content]
```

- **Runtime: Hono on Vercel**, one catch-all route around a pure router. `Runner.handle(Request)` returns HTML strings and JSON, which keeps it easy to test.
- **Caching.** Pages don't depend on the visitor, so they render with an empty cart and the CDN keeps them. When the `cart` cookie holds items, the runner's `content_for_header` dispatches the theme's public `cart:refresh` event, and the theme re-renders its cart sections through the Section Rendering API. Pages and section renders that carry a cart are `private, no-store`, and so is every `?sections=` render, with or without a cart: the CDN keys on the URL alone and serves its copy even to a request with a cookie, so a cached empty-cart drawer would reach shoppers whose carts hold pots. `section_id=` renders (filters, search, recommendations) hold no cart and stay cached.
- **Cookie cart.** The whole cart lives in the `cart` cookie, so any function instance can answer `/cart.js`, `/cart/add.js`, `/cart/change.js`, `/cart/update.js` and `/cart/clear.js` with Shopify's JSON shapes.
- **Cart changes on the way out.** Quantity changes name their line by key and go through one queue. Closing the drawer sends them at once; leaving any other way sends them with a keepalive request and keeps a copy in `sessionStorage`. That request can reach a function instance after the next page has read its cart, so the next page sends the same absolute amounts again first, renders from that answer and drops the copy.
- **Data.** `data/forms.json` (17 pot profiles and the wheel stages), `data/glazes.json` (six glazes and three clay bodies), `data/catalog.json` (18 products, 59 variants, 5 collections) and `data/content.json` (menus, pages, journal). The build needs no network and no Blender: renders and GLBs are committed.
- **Shopify behaviour emulated**: Section Rendering API, filter URLs with counts and `range_max`, sort options, `paginate`, predictive search (HTML section and `suggest.json`), recommendations, `form` tags with `posted_successfully?`, `model_viewer_tag`, `shop.metaobjects`, `Shopify.loadFeatures('model-viewer-ui')`, sitemap, robots and per-page meta with an OG image.

### Where the shim differs from Shopify

- No theme editor: `request.design_mode` is always false and settings come from the JSON files.
- `{% stylesheet %}` and `{% javascript %}` print nothing (the theme ships asset files instead). Theme blocks (`content_for`) are not implemented; the theme uses section blocks.
- Fonts: only Alegreya and Alegreya Sans are bundled; other `font_picker` choices fall back to the generic family.
- 3D: `model_viewer_tag` loads the same model-viewer build Shopify serves, but Shopify-XR is not available, so the AR button stays hidden in the demo. Shopify processes uploaded GLBs; whether it keeps `KHR_materials_variants` is checked at run time, and the model keeps its default glaze if not.
- Filters, search relevance and recommendations are simple stand-ins for Search & Discovery and Shopify's recommendation engine.
- No checkout, customer accounts, discounts or shipping rates. "Check out" lands on a page that says so. `payment_button` and `content_for_additional_checkout_buttons` print nothing, so the accelerated checkout buttons only appear on Shopify.
- Gift card: `/gift_cards/demo` renders `gift_card.liquid` with a made-up card ($75, $40 left). Shopify draws the QR code with its own `vendor/qrcode.js`; the demo serves a labelled stand-in from `public/vendor/shopify/` instead. Named date formats (`date: format: 'date'`) use the US English patterns.

## Install on a store

1. Download `bisque-theme.zip` from the demo, or `shopify theme push --path theme --unpublished`.
2. Create the `glaze` metaobject (fields `name`, `swatch` (colour), `finish`, `cone`, `description`, `pbr` (JSON)) with storefront access, and an entry per glaze.
3. Create product metafield definitions in the `bisque` namespace: `clay_body`, `cone`, `maker`, `edition`, `batch`, `class_length`, `class_level` (single line text); `food_safe`, `dishwasher_safe`, `microwave_safe` (true or false); `height_cm`, `width_cm` (decimal); `capacity_ml`, `class_seats` (integer); `profile` (JSON). Sized pieces also get variant `height_cm` and `width_cm`.
4. Name the glaze option "Glaze". Upload a GLB per product as 3D media; if it carries material variants named like the glazes, the model follows the chosen glaze.
5. In Search & Discovery, add filters for availability, price, the Glaze option, product type and `bisque.edition`.
6. Create the menus, a `journal` blog, and the `about`, `care`, `shipping` and `contact` pages. Section settings that point at the demo's products fall back to placeholders until you choose your own.

`npm run seed:store -- --store <shop>.myshopify.com` does steps 2 to 6 on a development store from the files in `data/` and `media/`, idempotently. It runs through `shopify store execute`, so the Shopify CLI keeps the token; `--dry-run` prints every mutation without calling Shopify.

## Run it locally

```sh
npm install
npm run dev            # http://localhost:3125, reloads theme edits
npm test               # Vitest: runner, cart API, filters, section rendering, shim, models, theme logic
npm run test:e2e       # Playwright, desktop and phone, including the 3D, reduced-motion, no-WebGL and software-renderer paths
npm run theme:check    # Shopify CLI 5.2.8 Theme Check
npm run build          # catalog, theme bundle, CDN images and models, theme zip
npm run models         # rebuild the GLBs from data/forms.json and data/glazes.json
npm run renders        # re-render photos and posters (needs Blender 5)
```

No secrets and no required environment variables; `.env.example` lists the optional ones. Theme schemas are written in English and moved to translation keys with `npm run theme:i18n`. `npm run og:image` redraws the share image.

## Quality

Lighthouse 13.4, mobile, on the local runner over HTTPS and HTTP/2 (as Vercel serves it) with the production build, 31 December 2026. Home was run three times and scored the same each time:

| Page | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Home | 99 | 100 | 100 | 100 | 1.9 s | 0 ms | 0.005 |
| Collection (Tableware) | 100 | 100 | 100 | 100 | 1.7 s | 0 ms | 0.005 |
| Product (Tea Bowl) | 99 | 100 | 100 | 100 | 1.7 s | 0 ms | 0.005 |
| Page (About) | 100 | 100 | 100 | 100 | 1.4 s | 0 ms | 0 |

- The cart page scores the same apart from SEO, which drops because `robots.txt` keeps crawlers off `/cart`, as Shopify's default does.
- Over HTTP/1.1 the same build scores 96 to 99 with LCP up to 2.6 s: Lighthouse then models six connections per host, and the first section's stylesheet waits behind the fonts and the hero image.
- Text keeps its line breaks while the web fonts load: metric-matched local fallback faces (`size-adjust` and the ascent, descent and line-gap overrides, measured against the demo's own text) and text measures in `em`, not `ch`.
- Theme Check: no errors or warnings.
- No sideways scroll and no console errors on 16 pages at 390, 768 and 1366 px, each with motion, with reduced motion and with WebGL switched off.
- CI (`.github/workflows/ci.yml`, Node 24): lint, typecheck, unit tests, build, Playwright (CI draws WebGL in software, so the scene tests name the renderer the page sees: a graphics chip for the live path, SwiftShader for the poster path), and Theme Check on a pinned CLI. The live-path test (tagged `@live-3d`) really draws in software and would starve the other browsers on the machine, so its two projects run after the rest, one test at a time. Playwright repeats only the last project with `--repeat-each`; to repeat everything, run `npx playwright test --project=desktop --project=phone --repeat-each=3`, then the same with `--project='desktop live 3D' --project='phone live 3D' --no-deps --workers=1`.

## Decisions and trade-offs

- **Design**: a working pottery, not a gallery. Ash-white page, the plate colour behind every pot, iron-oxide red for actions, slip brown for text and a dark kiln scheme with a kiln-glow accent. Alegreya for headings and prices, Alegreya Sans for everything else. One motion idea, "on the wheel": things turn, walls rise, glaze climbs. Nothing fades up, and motion only animates transform, opacity and clip-path.
- **3D as an enhancement, never a requirement**: every scene sits over a real image and a real radio group. A shopper on an old phone, with reduced motion, or on Save-Data gets the same content and never downloads three.js.
- **Procedural pots instead of photos**: one profile drives the GLB, the photos, the scenes and the scale drawing, so they can't drift apart, and the demo needs no stock or generated images.
- **three.js as a minified vendor asset** (the Theme Store allows minified third-party libraries); the theme's own scene code ships unminified.
- **Section CSS files instead of `{% stylesheet %}`**, so a page loads only the CSS of the sections on it.
- **Glaze facts are conservative**: cones and finishes follow common cone 6 practice, food safety is a per-piece metafield, and the care guide says what a studio would. No reviews or testimonials.

## What I'd do next

Theme blocks (`blocks/`) for the product page, customer account templates, more locales, a check of Shopify's GLB processing on a live store, a Theme Store review pass, and visual regression tests.

## Credits

Pots, glazes, photos and posters: our own procedural models, rendered in Blender. Fonts: Alegreya and Alegreya Sans, SIL Open Font License (`public/fonts/`). three.js and model-viewer: MIT.

MIT licensed. © 2026 Bibek Shrestha. https://sthbibek.com.np
