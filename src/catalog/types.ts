/** The Liquid-shaped catalog the runner renders with (built by src/catalog/studio.ts). Prices are integer cents. */

export type CatalogImage = {
  id: number;
  src: string;
  width: number;
  height: number;
  alt: string;
};

export type CatalogOption = { name: string; values: string[] };

export type CatalogVariant = {
  id: number;
  title: string;
  sku: string;
  available: boolean;
  price: number;
  compare_at_price: number | null;
  /** Option values in the product's option order. */
  options: string[];
  image_id: number | null;
  inventory_quantity?: number;
  metafields?: CatalogMetafields;
};

/** Metafield values keyed by namespace, then key. `type` mirrors Shopify's metafield types. */
export type MetafieldValue = { type: string; value: unknown };
export type CatalogMetafields = Record<string, Record<string, MetafieldValue>>;

/** Product media in Shopify's order: photos, then the 3D model. */
export type CatalogMedia =
  | { kind: 'image'; image: CatalogImage }
  | { kind: 'model'; id: number; alt: string; preview: CatalogImage; src: string };

export type CatalogProduct = {
  id: number;
  handle: string;
  title: string;
  vendor: string;
  type: string;
  tags: string[];
  description_html: string;
  url: string;
  available: boolean;
  options: CatalogOption[];
  variants: CatalogVariant[];
  images: CatalogImage[];
  media: CatalogMedia[];
  /** Collection handles the product belongs to. */
  collections: string[];
  created_at: string;
  metafields: CatalogMetafields;
};

export type CatalogCollection = {
  id: number;
  handle: string;
  title: string;
  description_html: string;
  url: string;
  image: CatalogImage | null;
  /** Product handles in the collection's manual order. */
  products: string[];
};

export type Catalog = {
  shop: {
    name: string;
    currency: string;
    money_format: string;
    money_with_currency_format: string;
  };
  products: CatalogProduct[];
  collections: CatalogCollection[];
  /** The shop's Files (section posters), by file name without extension: shopify://shop_images/<name>.jpg. */
  files: Record<string, CatalogImage>;
  /** Glaze metaobjects (shop.metaobjects.glaze). */
  glazes: Array<{ handle: string; name: string; swatch: string; finish: string; cone: string; description: string; pbr: Record<string, unknown> }>;
  fetchedAt: string;
  source: 'live' | 'snapshot';
};
