/** Turns stored setting values into what Liquid sees: drops for media, resources and colours. */
import { ColorDrop, ColorSchemeDrop, ImageDrop } from '../shim/drops.js';
import { fontFromHandle } from '../shim/fonts.js';
import { BlogDrop, LinklistsDrop, pageDrop, type DropFactory } from './objects.js';
import { SIDEBAR_TYPES, defaultsFor, type BlockSchema, type SectionSchema, type SettingSchema, type TemplateSection, type Theme } from './theme.js';

export type ResolveContext = { factory: DropFactory; theme: Theme };

/** Demo image library: shopify://shop_images/<name>.jpg is a poster from the shop's Files, or else that product's photo. */
export function resolveImage(value: unknown, factory: DropFactory): ImageDrop | null {
  if (typeof value !== 'string' || !value) return null;
  const name = value.replace(/^shopify:\/\/shop_images\//, '').replace(/\.[a-z0-9]+$/i, '');
  const file = factory.store.catalog.files[name];
  if (file) return new ImageDrop(file);
  return factory.product(name)?.featured_image ?? null;
}

export function resolveUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const match = /^shopify:\/\/(collections|products|pages|blogs)\/(.+)$/.exec(value);
  return match ? `/${match[1]}/${match[2]}` : value;
}

export function colorSchemes(theme: Theme): ColorSchemeDrop[] {
  const schemes = (theme.settingsData.color_schemes ?? {}) as Record<string, { settings?: Record<string, string> }>;
  return Object.entries(schemes).map(([id, scheme]) => new ColorSchemeDrop(id, scheme.settings ?? {}));
}

export function resolveSetting(setting: SettingSchema, value: unknown, context: ResolveContext): unknown {
  const { factory, theme } = context;
  switch (setting.type) {
    case 'image_picker':
      return resolveImage(value, factory);
    case 'product':
      return typeof value === 'string' && value ? factory.product(value) : null;
    case 'product_list':
      return Array.isArray(value) ? factory.products(value as string[]) : [];
    case 'collection':
      return typeof value === 'string' && value ? factory.collection(value) : null;
    case 'collection_list':
      return Array.isArray(value)
        ? (value as string[]).map((handle) => factory.collection(handle)).filter((drop) => drop !== null)
        : [];
    case 'page': {
      const page = typeof value === 'string' ? factory.store.page(value) : undefined;
      return page ? pageDrop(page) : null;
    }
    case 'blog':
      return typeof value === 'string' && factory.store.blog(value) ? new BlogDrop(factory, value) : null;
    case 'article': {
      if (typeof value !== 'string') return null;
      const [blog, handle] = value.split('/');
      return factory.store.blog(blog) ? new BlogDrop(factory, blog).article(handle) : null;
    }
    case 'link_list':
      return typeof value === 'string' && value ? new LinklistsDrop(factory).liquidMethodMissing(value) ?? null : null;
    case 'color':
      return typeof value === 'string' && value ? new ColorDrop(value) : null;
    case 'color_scheme': {
      const schemes = colorSchemes(theme);
      return schemes.find((scheme) => scheme.id === value) ?? schemes[0] ?? null;
    }
    case 'color_scheme_group':
      return colorSchemes(theme);
    case 'font_picker':
      return fontFromHandle(typeof value === 'string' ? value : null);
    case 'url':
      return resolveUrl(value);
    case 'range':
    case 'number':
      return value === null || value === '' || value === undefined ? null : Number(value);
    case 'checkbox':
      return value === true || value === 'true';
    case 'video':
    case 'video_url':
      return null;
    default:
      return value === '' || value === undefined ? null : value;
  }
}

export function resolveSettings(
  schemaSettings: SettingSchema[] = [],
  values: Record<string, unknown> = {},
  context: ResolveContext,
): Record<string, unknown> {
  const merged = { ...defaultsFor(schemaSettings), ...values };
  const resolved: Record<string, unknown> = {};
  for (const setting of schemaSettings) {
    if (!setting.id || SIDEBAR_TYPES.has(setting.type)) continue;
    resolved[setting.id] = resolveSetting(setting, merged[setting.id], context);
  }
  return resolved;
}

/** What `block.shopify_attributes` prints (the editor's data attribute). */
export function shopifyAttributes(id: string, type: string): string {
  const payload = JSON.stringify({ id, type }).replace(/"/g, '&quot;');
  return `data-shopify-editor-block="${payload}"`;
}

function blockSchema(schema: SectionSchema, type: string): BlockSchema | undefined {
  return schema.blocks?.find((block) => block.type === type);
}

export function buildSectionObject(
  id: string,
  schema: SectionSchema,
  entry: TemplateSection,
  context: ResolveContext,
  index: number,
  location: string,
) {
  const order = entry.block_order ?? Object.keys(entry.blocks ?? {});
  const blocks = order.flatMap((blockId) => {
    const block = entry.blocks?.[blockId];
    if (!block || block.disabled) return [];
    const definition = blockSchema(schema, block.type);
    if (!definition) return [];
    return [
      {
        id: blockId,
        type: block.type,
        settings: resolveSettings(definition.settings, block.settings, context),
        shopify_attributes: shopifyAttributes(blockId, block.type),
      },
    ];
  });
  return {
    id,
    index,
    index0: index - 1,
    location,
    settings: resolveSettings(schema.settings, entry.settings, context),
    blocks,
  };
}

/** The global `settings` object: theme settings from settings_data.json over schema defaults. */
export function buildThemeSettings(context: ResolveContext): Record<string, unknown> {
  const settings: Record<string, unknown> = {};
  for (const group of context.theme.settingsSchema) {
    for (const setting of group.settings ?? []) {
      if (!setting.id || SIDEBAR_TYPES.has(setting.type)) continue;
      const stored = context.theme.settingsData[setting.id] ?? setting.default ?? null;
      settings[setting.id] = resolveSetting(setting, stored, context);
    }
  }
  return settings;
}
