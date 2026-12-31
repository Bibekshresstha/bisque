/**
 * The demo store's data: catalog (mock.shop + demo layer) plus pages, journal and menus.
 * Immutable after load; every request builds its own Liquid drops from it.
 */
import type { Catalog, CatalogCollection, CatalogProduct, CatalogVariant } from '../catalog/types.js';

export type MenuLink = { title: string; url: string; links?: MenuLink[] };
export type ContentPage = { handle: string; title: string; template_suffix: string; content_html: string };
export type ContentArticle = {
  handle: string;
  title: string;
  published_at: string;
  author: string;
  tags: string[];
  image_product?: string;
  excerpt: string;
  content_html: string;
};
export type Content = {
  menus: Record<string, { title: string; links: MenuLink[] }>;
  pages: ContentPage[];
  blogs: Record<string, { title: string; articles: ContentArticle[] }>;
};

export class Store {
  readonly productsByHandle = new Map<string, CatalogProduct>();
  readonly variantsById = new Map<number, { product: CatalogProduct; variant: CatalogVariant }>();
  readonly collectionsByHandle = new Map<string, CatalogCollection>();
  readonly allCollection: CatalogCollection;

  constructor(
    readonly catalog: Catalog,
    readonly content: Content,
  ) {
    for (const product of catalog.products) {
      this.productsByHandle.set(product.handle, product);
      for (const variant of product.variants) this.variantsById.set(variant.id, { product, variant });
    }
    for (const collection of catalog.collections) this.collectionsByHandle.set(collection.handle, collection);
    this.allCollection = {
      id: 1,
      handle: 'all',
      title: 'Everything',
      description_html: '',
      url: '/collections/all',
      image: null,
      products: catalog.products.map((product) => product.handle),
    };
  }

  product(handle: string): CatalogProduct | undefined {
    return this.productsByHandle.get(handle);
  }

  collection(handle: string): CatalogCollection | undefined {
    return handle === 'all' ? this.allCollection : this.collectionsByHandle.get(handle);
  }

  page(handle: string): ContentPage | undefined {
    return this.content.pages.find((page) => page.handle === handle);
  }

  blog(handle: string) {
    return this.content.blogs[handle];
  }
}
