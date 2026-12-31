/**
 * Turns the studio's own data (data/catalog.json, forms.json, glazes.json) into the
 * Liquid-shaped Catalog the runner renders and the seed script sends to Shopify.
 * Dimensions, capacity and the outline used for scale drawings are measured from each
 * pot's lathe profile, so the specs can never disagree with the 3D model or the photos.
 */
import { arcLengths, profileLoop, sectionPath, silhouettePath } from '../../theme/assets/bisque-forms.js';
import type { Catalog, CatalogCollection, CatalogImage, CatalogMedia, CatalogMetafields, CatalogProduct, CatalogVariant } from './types.js';

export type Point = [number, number];
export type FormProfile = {
  outer: Point[];
  foot: number;
  thickness: number;
  floor: number;
  rings?: { count: number; depth: number; from: number; to: number };
  seam?: { height: number; depth: number };
  handle?: { top: Point; bottom: Point; reach: number; width: number; depth: number; angle: number };
  pinch?: { angle: number; height: number; amount: number; spread: number };
  lid?: Point[];
  spout?: { path: Point[]; radius: [number, number]; angle: number };
};
export type WheelStage = { id: string; outer?: Point[]; inner?: Point[]; form?: string; wobble: number };
export type FormsFile = { forms: Record<string, FormProfile>; wheel: { stages: WheelStage[] } };

export type GlazePbr = {
  color: string;
  pool: string;
  break: string;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  speckle: number;
  transmission: number;
  runs: number;
};
export type Glaze = { handle: string; name: string; swatch: string; finish: string; cone: string; description: string; pbr: GlazePbr };
export type Clay = { name: string; raw: string; bisque: string; fired: string; speckle: number };
export type GlazesFile = { clays: Record<string, Clay>; glazes: Glaze[] };

export type SourceProduct = {
  handle: string;
  title: string;
  type: string;
  form: string | null;
  clay: string;
  maker: string;
  edition: 'studio_line' | 'small_batch' | 'one_of_a_kind' | 'class';
  batch?: string;
  collections: string[];
  tags: string[];
  description: string;
  options: Array<{ name: string; values: string[] }>;
  price?: number;
  prices?: Record<string, number>;
  stock: number[];
  food_safe: boolean;
  dishwasher_safe?: boolean;
  microwave_safe?: boolean;
  size_scale?: Record<string, number>;
  class?: { length: string; seats: number; level: string };
  created_at: string;
};
export type SourceCollection = { handle: string; title: string; description: string; image_product: string };
export type CatalogFile = {
  shop: { name: string; display_name: string; currency: string; money_format: string; money_with_currency_format: string };
  makers: Record<string, string>;
  products: SourceProduct[];
  collections: SourceCollection[];
};

export type StudioData = {
  catalog: CatalogFile;
  forms: Record<string, FormProfile>;
  wheel: FormsFile['wheel'];
  glazes: Glaze[];
  clays: Record<string, Clay>;
  /** Content hashes by media file name (load.ts mediaVersions), added to the URLs as ?v=. */
  versions?: Record<string, string>;
};

/** Photo masters are rendered at 4:5. */
export const PHOTO = { width: 1440, height: 1800 };

/** Section posters: renders of the same pots, uploaded to the shop's Files (scripts/render.ts). */
export const POSTERS: Array<{ name: string; width: number; height: number; alt: string }> = [
  { name: 'hero', width: 1440, height: 1800, alt: 'A celadon vase, an ash moon jar, a tenmoku tea bowl and a speckled white mug, grouped together' },
  { name: 'wheel-wedge', width: 960, height: 1200, alt: 'A wedged ball of buff clay on the wheel head' },
  { name: 'wheel-centre', width: 960, height: 1200, alt: 'The clay centred into a low dome' },
  { name: 'wheel-open', width: 960, height: 1200, alt: 'The centred clay opened, with a thick floor and wall' },
  { name: 'wheel-pull', width: 960, height: 1200, alt: 'The wall pulled up into a tall cylinder' },
  { name: 'wheel-shape', width: 960, height: 1200, alt: 'The cylinder shaped into a vase with a narrow neck' },
  { name: 'kiln-raw', width: 960, height: 1200, alt: 'The vase leather-hard, before any firing' },
  { name: 'kiln-bisque', width: 960, height: 1200, alt: 'The same vase after the bisque firing, pale and dry' },
  { name: 'kiln-glazed', width: 960, height: 1200, alt: 'The same vase after the glaze firing, in celadon' },
  { name: 'shelf', width: 1800, height: 1200, alt: 'Five pots in a row on an oak shelf' },
];

export function handleize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function glazeByName(glazes: Glaze[], name: string): Glaze {
  const glaze = glazes.find((entry) => entry.name === name || entry.handle === handleize(name));
  if (!glaze) throw new Error(`Unknown glaze "${name}"`);
  return glaze;
}

const round = (value: number, step: number) => Math.round(value / step) * step;

/** Measurements of a form in cm and ml, plus its silhouette for scale drawings. */
export function measure(form: FormProfile, scale = 1) {
  const loops = profileLoop(form) as { glaze: Point[]; foot: Point[]; bodyCount: number; rimCount: number; height: number };
  const lidTop = form.lid ? Math.max(...form.lid.map((p) => p[1])) : 0;
  const height = Math.max(loops.height, lidTop) * scale;
  const width = 2 * Math.max(...form.outer.map((p) => p[0])) * scale;
  // Capacity: the inside, from the floor to 1 cm under the rim, as a solid of revolution.
  const inner = loops.glaze.slice(loops.bodyCount + loops.rimCount).slice().reverse();
  const fill = loops.height - 1;
  let volume = 0;
  for (let i = 1; i < inner.length; i++) {
    const [r0, y0] = inner[i - 1];
    const [r1, y1] = inner[i];
    const a = Math.min(y0, y1);
    const b = Math.min(Math.max(y0, y1), fill);
    if (b <= a) continue;
    const r = (r0 + r1) / 2;
    volume += Math.PI * r * r * (b - a);
  }
  const outline = silhouettePath(form) as string;
  // The drawn silhouette's own height (no lid, unrounded), so the drawing stands on its base line.
  const outlineHeight = Math.max(...[...outline.matchAll(/-?[\d.]+ (-?[\d.]+)/g)].map((match) => Number(match[1])));
  return {
    height_cm: round(height, 0.5),
    outline_height: outlineHeight,
    width_cm: round(width, 0.5),
    capacity_ml: Math.round((volume * scale ** 3) / 10) * 10,
    outline,
    section: sectionPath(form) as string,
    profile_length: (arcLengths(loops.glaze) as { total: number }).total,
  };
}

/** Edition labels, as the metafield stores them (shown in filters and badges; the theme handleizes them). */
export const EDITIONS: Record<SourceProduct['edition'], string> = {
  studio_line: 'Studio line',
  small_batch: 'Small batch',
  one_of_a_kind: 'One of a kind',
  class: 'Class',
};

const CAPACITY_TYPES = new Set(['Mug', 'Cup', 'Bowl', 'Pitcher', 'Teapot', 'Jar']);

const ID = { product: 8_810_000_000, variant: 46_100_000_000, image: 37_200_000_000, file: 37_900_000_000, model: 29_300_000_000, collection: 4_400_000_000 };

/** File names of a product's photos, one per glaze (classes have a single photo). */
export function photoNames(product: SourceProduct): Array<{ name: string; glaze: string | null }> {
  const glazeOption = product.options.find((option) => option.name === 'Glaze');
  if (!product.form || !glazeOption) return [{ name: product.handle, glaze: null }];
  return glazeOption.values.map((value) => ({ name: `${product.handle}--${handleize(value)}`, glaze: value }));
}

function cartesian(options: Array<{ values: string[] }>): string[][] {
  return options.reduce<string[][]>((rows, option) => rows.flatMap((row) => option.values.map((value) => [...row, value])), [[]]);
}

function metafield(type: string, value: unknown) {
  return { type, value };
}

export function buildCatalog(data: StudioData, imageBase = '/cdn/images', modelBase = '/cdn/models'): Catalog {
  const { catalog } = data;
  const versioned = (base: string, name: string) => `${base}/${name}${data.versions?.[name] ? `?v=${data.versions[name]}` : ''}`;
  const products: CatalogProduct[] = catalog.products.map((source, index) => {
    const form = source.form ? data.forms[source.form] : null;
    if (source.form && !form) throw new Error(`${source.handle}: unknown form ${source.form}`);
    const clay = data.clays[source.clay];
    const productId = ID.product + index;
    const photos = photoNames(source);
    const images: CatalogImage[] = photos.map((photo, k) => ({
      id: ID.image + index * 100 + k,
      src: versioned(imageBase, `${photo.name}.jpg`),
      width: PHOTO.width,
      height: PHOTO.height,
      alt: photo.glaze ? `${source.title} in ${photo.glaze} glaze` : source.title,
    }));
    const media: CatalogMedia[] = images.map((image) => ({ kind: 'image', image }));
    if (form) {
      media.push({
        kind: 'model',
        id: ID.model + index,
        alt: `${source.title}, 3D model`,
        preview: images[0],
        src: versioned(modelBase, `${source.handle}.glb`),
      });
    }

    const rows = cartesian(source.options);
    const variants: CatalogVariant[] = rows.map((values, j) => {
      const priced = source.prices ? values.map((value) => source.prices?.[value]).find((value) => value !== undefined) : undefined;
      const price = priced ?? source.price;
      if (price === undefined) throw new Error(`${source.handle}: no price for ${values.join(' / ')}`);
      const stock = source.stock[j] ?? 0;
      const glazeIndex = source.options.findIndex((option) => option.name === 'Glaze');
      const image = glazeIndex >= 0 ? images.find((entry, k) => photos[k].glaze === values[glazeIndex]) : images[0];
      const sizeScale = source.size_scale ? values.map((value) => source.size_scale?.[value]).find((value) => value !== undefined) : undefined;
      const variantMetafields: CatalogMetafields = {};
      if (form && sizeScale) {
        const size = measure(form, sizeScale);
        variantMetafields.bisque = {
          height_cm: metafield('number_decimal', size.height_cm),
          width_cm: metafield('number_decimal', size.width_cm),
        };
      }
      return {
        id: ID.variant + index * 100 + j,
        title: values.join(' / '),
        sku: `WW-${handleize(source.handle).slice(0, 10).toUpperCase()}-${String(j + 1).padStart(2, '0')}`,
        available: stock > 0,
        inventory_quantity: stock,
        price,
        compare_at_price: null,
        options: values,
        image_id: image?.id ?? null,
        metafields: variantMetafields,
      };
    });

    const fields: Record<string, { type: string; value: unknown }> = {
      clay_body: metafield('single_line_text_field', clay.name),
      cone: metafield('single_line_text_field', 'Cone 6'),
      maker: metafield('single_line_text_field', catalog.makers[source.maker] ?? source.maker),
      edition: metafield('single_line_text_field', EDITIONS[source.edition]),
      food_safe: metafield('boolean', source.food_safe),
    };
    if (source.batch) fields.batch = metafield('single_line_text_field', source.batch);
    if (source.dishwasher_safe !== undefined) fields.dishwasher_safe = metafield('boolean', source.dishwasher_safe);
    if (source.microwave_safe !== undefined) fields.microwave_safe = metafield('boolean', source.microwave_safe);
    if (form) {
      const size = measure(form);
      fields.height_cm = metafield('number_decimal', size.height_cm);
      fields.width_cm = metafield('number_decimal', size.width_cm);
      if (CAPACITY_TYPES.has(source.type)) fields.capacity_ml = metafield('number_integer', size.capacity_ml);
      fields.profile = metafield('json', { form: source.form, outline: size.outline, section: size.section, outline_height: size.outline_height, height: size.height_cm, width: size.width_cm, clay: source.clay, ...form });
    }
    if (source.class) {
      fields.class_length = metafield('single_line_text_field', source.class.length);
      fields.class_seats = metafield('number_integer', source.class.seats);
      fields.class_level = metafield('single_line_text_field', source.class.level);
    }

    return {
      id: productId,
      handle: source.handle,
      title: source.title,
      vendor: catalog.shop.display_name,
      type: source.type,
      tags: source.tags,
      description_html: source.description,
      url: `/products/${source.handle}`,
      available: variants.some((variant) => variant.available),
      options: source.options,
      variants,
      images,
      media,
      collections: source.collections,
      created_at: source.created_at,
      metafields: { bisque: fields },
    };
  });

  const byHandle = new Map(products.map((product) => [product.handle, product]));
  const collections: CatalogCollection[] = catalog.collections.map((source, index) => ({
    id: ID.collection + index,
    handle: source.handle,
    title: source.title,
    description_html: source.description,
    url: `/collections/${source.handle}`,
    image: byHandle.get(source.image_product)?.images[0] ?? null,
    products: products.filter((product) => product.collections.includes(source.handle)).map((product) => product.handle),
  }));

  return {
    shop: {
      name: catalog.shop.name,
      currency: catalog.shop.currency,
      money_format: catalog.shop.money_format,
      money_with_currency_format: catalog.shop.money_with_currency_format,
    },
    products,
    collections,
    files: Object.fromEntries(
      POSTERS.map((poster, index) => [
        poster.name,
        { id: ID.file + index, src: versioned(imageBase, `${poster.name}.jpg`), width: poster.width, height: poster.height, alt: poster.alt },
      ]),
    ),
    glazes: data.glazes,
    fetchedAt: '2026-12-31T00:00:00Z',
    source: 'snapshot',
  };
}
