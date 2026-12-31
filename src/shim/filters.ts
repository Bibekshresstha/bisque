import { Drop, toValue, type Context, type Liquid } from 'liquidjs';
import { IMAGE_WIDTHS, localImageUrl } from '../catalog/images.js';
import { escapeHtml, htmlAttributes, safeJson } from './escape.js';
import { FontDrop, fontFaceRule } from './fonts.js';
import { ColorDrop, ImageDrop, ImageUrlDrop, parseHex, toHex } from './drops.js';
import { formatMoney, stripTrailingZeros } from './money.js';
import { placeholderSvg } from './placeholders.js';

type FilterArg = unknown;
type FilterThis = { context: Context };

/** LiquidJS literals (nil, empty, blank) arrive as Drops; the shim's own drops stay intact. */
function plain(value: unknown): unknown {
  return value instanceof Drop && isLiteralDrop(value) ? toValue(value) : value;
}

function isLiteralDrop(value: Drop): boolean {
  const name = value.constructor.name;
  return name === 'NullDrop' || name === 'EmptyDrop' || name === 'BlankDrop';
}

/** Keyword arguments arrive from LiquidJS as [key, value] pairs after the positional ones. */
export function splitArgs(args: FilterArg[]): { positional: unknown[]; named: Record<string, unknown> } {
  const positional: unknown[] = [];
  const named: Record<string, unknown> = {};
  for (const arg of args) {
    if (Array.isArray(arg) && arg.length === 2 && typeof arg[0] === 'string') named[arg[0]] = plain(arg[1]);
    else positional.push(plain(arg));
  }
  return { positional, named };
}

export type ShimEnvironment = {
  locale: Record<string, unknown>;
  localeCode: string;
  moneyFormat: string;
  moneyWithCurrencyFormat: string;
  assetUrl: (filename: string) => string;
  assetContent: (filename: string) => string | null;
};

/** Per-render state the filters write to (preloads collected for content_for_header). */
export type RenderState = { preloads: string[]; host?: string };

/** Shopify's image_url returns a protocol-relative CDN URL (//cdn.shopify.com/…); the demo's CDN is its own host. */
function cdnUrl(url: string, state: RenderState | null): string {
  return state?.host && url.startsWith('/') && !url.startsWith('//') ? `//${state.host}${url}` : url;
}

function renderState(self: FilterThis | undefined): RenderState | null {
  const state = self?.context?.globals as { __state?: RenderState } | undefined;
  return state?.__state ?? null;
}

/** Default srcset widths, capped at the width requested in image_url. */
export const DEFAULT_WIDTHS = IMAGE_WIDTHS;

function imageFrom(input: unknown): ImageDrop | null {
  if (input instanceof ImageDrop) return input;
  if (input instanceof ImageUrlDrop) return input.info.image;
  if (input && typeof input === 'object') {
    const record = input as Record<string, unknown>;
    for (const key of ['featured_image', 'featured_media', 'preview_image', 'image']) {
      const value = record[key];
      if (value instanceof ImageDrop) return value;
    }
  }
  return null;
}

function withParams(src: string, params: Record<string, string | number | null | undefined>): string {
  const query = Object.entries(params)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&');
  if (!query) return src;
  return `${src}${src.includes('?') ? '&' : '?'}${query}`;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

/** Output size after Shopify's CDN rules: never upscale, keep the aspect ratio unless cropped. */
export function outputSize(
  image: { width: number; height: number } | null,
  width: number | null,
  height: number | null,
  crop: string | null,
): { width: number | null; height: number | null } {
  if (!image) return { width, height };
  const ratio = image.width / image.height;
  if (width && height && crop) {
    const scale = Math.min(1, image.width / width, image.height / height);
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  }
  if (width && height) {
    const w = Math.min(width, image.width, Math.round(height * ratio));
    return { width: w, height: Math.round(w / ratio) };
  }
  if (width) {
    const w = Math.min(width, image.width);
    return { width: w, height: Math.round(w / ratio) };
  }
  if (height) {
    const h = Math.min(height, image.height);
    return { width: Math.round(h * ratio), height: h };
  }
  return { width: image.width, height: image.height };
}

export function imageUrl(input: unknown, named: Record<string, unknown>, state: RenderState | null = null): ImageUrlDrop | string {
  const image = imageFrom(input);
  const src = image?.src ?? (typeof input === 'string' ? input : '');
  if (!src) return '';
  const width = toNumber(named.width);
  const height = toNumber(named.height);
  const crop = typeof named.crop === 'string' ? named.crop : null;
  const size = outputSize(image, width, height, width && height ? crop : null);
  const url = localImageUrl(src, size.width, image?.width ?? null) ?? withParams(src, { width, height, crop: width && height ? crop : null });
  return new ImageUrlDrop(cdnUrl(url, state), { image, width: size.width, height: size.height, crop });
}

export function imageTag(input: unknown, named: Record<string, unknown>, state: RenderState | null): string {
  const drop = input instanceof ImageUrlDrop ? input : null;
  const url = drop ? drop.url : String(input ?? '');
  if (!url) return '';
  const image = drop?.info.image ?? null;
  const baseSrc = image?.src ?? url;
  const maxWidth = drop?.info.width ?? image?.width ?? null;
  const ratio = drop?.info.width && drop.info.height ? drop.info.height / drop.info.width : null;
  const cropped = Boolean(drop?.info.crop && drop.info.width && drop.info.height);

  let srcset: string | null = null;
  if ('srcset' in named) {
    srcset = named.srcset ? String(named.srcset) : null;
  } else if (maxWidth) {
    const requested =
      typeof named.widths === 'string'
        ? named.widths.split(',').map((value) => Number.parseInt(value.trim(), 10)).filter((value) => value > 0)
        : [...DEFAULT_WIDTHS, maxWidth];
    const widths = [...new Set(requested.filter((value) => value <= maxWidth))].sort((a, b) => a - b);
    if (widths.length > 0) {
      srcset = widths
        .map((width) => {
          const params: Record<string, number | string | null> = { width };
          if (cropped && ratio) {
            params.height = Math.round(width * ratio);
            params.crop = drop?.info.crop ?? null;
          }
          return `${cdnUrl(localImageUrl(baseSrc, width, image?.width ?? null) ?? withParams(baseSrc, params), state)} ${width}w`;
        })
        .join(', ');
    }
  }

  const width = 'width' in named ? named.width : drop?.info.width;
  const height = 'height' in named ? named.height : drop?.info.height;
  const alt = 'alt' in named ? named.alt : (image?.alt ?? '');
  const preload = named.preload === true || named.preload === 'true';
  if (preload && state) {
    const sizes = named.sizes ? ` imagesizes="${escapeHtml(named.sizes)}"` : '';
    const set = srcset ? ` imagesrcset="${escapeHtml(srcset)}"` : '';
    state.preloads.push(`<link rel="preload" as="image" href="${escapeHtml(url)}"${set}${sizes} fetchpriority="high">`);
  }

  const passthrough: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(named)) {
    if (['width', 'height', 'alt', 'widths', 'srcset', 'preload', 'sizes', 'class', 'loading', 'fetchpriority'].includes(key)) continue;
    passthrough[key.replace(/_/g, '-')] = value;
  }
  const rest = htmlAttributes({
    srcset,
    width: width ?? undefined,
    height: height ?? undefined,
    loading: named.loading,
    fetchpriority: named.fetchpriority ?? (preload ? 'high' : undefined),
    sizes: named.sizes,
    class: named.class,
    ...passthrough,
  });
  return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt ?? '')}"${rest ? ` ${rest}` : ''}>`;
}

function lookup(locale: Record<string, unknown>, path: string): unknown {
  let value: unknown = locale;
  for (const part of path.split('.')) {
    value = value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined;
  }
  return value;
}

export function translate(environment: ShimEnvironment, key: unknown, named: Record<string, unknown>): string {
  const path = String(key ?? '');
  let value = lookup(environment.locale, path);
  if (value && typeof value === 'object' && 'count' in named) {
    const count = Number(named.count);
    const forms = value as Record<string, unknown>;
    value = (count === 0 && forms.zero) || (count === 1 ? forms.one : forms.other) || forms.other;
  }
  if (typeof value !== 'string') return `Translation missing: ${environment.localeCode}.${path}`;
  const interpolated = value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
    name in named ? String(named[name] ?? '') : match,
  );
  return path.endsWith('_html') ? interpolated : escapeHtml(interpolated);
}

export function handleize(input: unknown): string {
  return String(input ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function colorOf(input: unknown): { r: number; g: number; b: number; a: number } | null {
  if (input instanceof ColorDrop) return { r: input.red, g: input.green, b: input.blue, a: input.alpha };
  return parseHex(String(input ?? ''));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h * 60, s * 100, l * 100];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function formatColor(c: { r: number; g: number; b: number; a: number }): string {
  return c.a < 1 ? `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Number(c.a.toFixed(2))})` : toHex(c.r, c.g, c.b);
}

export function colorModify(input: unknown, property: string, value: number): string {
  const color = colorOf(input);
  if (!color) return '';
  if (property === 'alpha') return formatColor({ ...color, a: Math.max(0, Math.min(1, value)) });
  if (['red', 'green', 'blue'].includes(property)) {
    const key = property[0] as 'r' | 'g' | 'b';
    return formatColor({ ...color, [key]: Math.max(0, Math.min(255, value)) });
  }
  const [h, s, l] = rgbToHsl(color.r, color.g, color.b);
  const next = { hue: [value, s, l], saturation: [h, value, l], lightness: [h, s, value] }[property];
  if (!next) return formatColor(color);
  const [r, g, b] = hslToRgb(next[0], next[1], next[2]);
  return formatColor({ r, g, b, a: color.a });
}

export function colorMix(a: unknown, b: unknown, weight: number): string {
  const first = colorOf(a);
  const second = colorOf(b);
  if (!first || !second) return '';
  const w = Math.max(0, Math.min(100, weight)) / 100;
  return formatColor({
    r: first.r * w + second.r * (1 - w),
    g: first.g * w + second.g * (1 - w),
    b: first.b * w + second.b * (1 - w),
    a: first.a * w + second.a * (1 - w),
  });
}

function shiftLightness(input: unknown, amount: number): string {
  const color = colorOf(input);
  if (!color) return '';
  const [h, s, l] = rgbToHsl(color.r, color.g, color.b);
  const [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(100, l + amount)));
  return formatColor({ r, g, b, a: color.a });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Shopify's English named date formats (the ones these codes can print). */
const DATE_FORMATS: Record<string, string> = {
  abbreviated_date: '%b %-d, %Y',
  basic: '%m/%d/%Y',
  date: '%B %-d, %Y',
  on_date: 'on %b %-d, %Y',
};

/** The few strftime codes the theme's time_tag formats use. */
export function strftime(input: unknown, format: string): string {
  const date = new Date(String(input ?? ''));
  if (Number.isNaN(date.getTime())) return String(input ?? '');
  return format.replace(/%(-?)([a-zA-Z%])/g, (match, flag: string, code: string) => {
    const pad = (n: number) => (flag === '-' ? String(n) : String(n).padStart(2, '0'));
    switch (code) {
      case 'B': return MONTHS[date.getUTCMonth()];
      case 'b': return MONTHS[date.getUTCMonth()].slice(0, 3);
      case 'd': return pad(date.getUTCDate());
      case 'e': return String(date.getUTCDate());
      case 'm': return pad(date.getUTCMonth() + 1);
      case 'Y': return String(date.getUTCFullYear());
      case 'y': return String(date.getUTCFullYear()).slice(2);
      case '%': return '%';
      default: return match;
    }
  });
}

export function highlight(input: unknown, terms: unknown): string {
  const text = String(input ?? '');
  const words = String(terms ?? '')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 1)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return text;
  // Only highlight outside tags.
  return text.replace(/(<[^>]*>)|([^<]+)/g, (match, tag: string | undefined, chunk: string | undefined) =>
    tag ? tag : (chunk ?? '').replace(new RegExp(`(${words.join('|')})`, 'gi'), '<mark class="highlight">$1</mark>'),
  );
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (value instanceof ImageUrlDrop) return value.url;
  return value;
}

type ModelLike = { media_type: string; id: number; alt: string; sources: Array<{ url: string; format: string }>; preview_image: ImageDrop | null };

/** Shopify's model_viewer_tag: a <model-viewer> element with alt, poster and camera-controls; named args add or override attributes. */
export function modelViewerTag(input: unknown, named: Record<string, unknown>, state: RenderState | null = null): string {
  const model = input as ModelLike | null;
  if (!model || model.media_type !== 'model') return '';
  const source = model.sources.find((entry) => entry.format === 'glb') ?? model.sources[0];
  const preview = model.preview_image;
  const poster = preview ? cdnUrl(localImageUrl(preview.src, 960, preview.width) ?? withParams(preview.src, { width: 960 }), state) : null;
  const { image_size: _imageSize, ...rest } = named;
  void _imageSize;
  const attributes: Record<string, unknown> = {
    src: source?.url,
    'camera-controls': 'true',
    style: '--poster-color: transparent;',
    'data-shopify-feature': '1.12',
    'data-shopify-media-id': model.id,
    alt: model.alt,
    poster,
  };
  for (const [key, value] of Object.entries(rest)) attributes[key.replace(/_/g, '-')] = value;
  return `<model-viewer ${htmlAttributes(attributes)}></model-viewer>`;
}

export function registerShopifyFilters(engine: Liquid, environment: ShimEnvironment): void {
  const reg = (name: string, fn: (this: FilterThis, input: unknown, ...args: FilterArg[]) => unknown) =>
    engine.registerFilter(name, fn as never);

  reg('image_url', function (input, ...args) {
    return imageUrl(input, splitArgs(args).named, renderState(this));
  });
  reg('image_tag', function (input, ...args) {
    return imageTag(input, splitArgs(args).named, renderState(this));
  });
  reg('model_viewer_tag', function (input, ...args) {
    return modelViewerTag(input, splitArgs(args).named, renderState(this));
  });
  // Accelerated checkout buttons come from Shopify's checkout, which the demo has none of.
  reg('payment_button', () => '');
  reg('placeholder_svg_tag', (name, className) => placeholderSvg(String(name ?? 'image'), className ? String(className) : ''));
  reg('money', (input) => formatMoney(input, environment.moneyFormat));
  reg('money_with_currency', (input) => formatMoney(input, environment.moneyWithCurrencyFormat));
  reg('money_without_currency', (input) => formatMoney(input, '{{amount}}'));
  reg('money_without_trailing_zeros', (input) => stripTrailingZeros(formatMoney(input, environment.moneyFormat)));
  reg('t', (key, ...args) => translate(environment, key, splitArgs(args).named));
  reg('asset_url', (filename) => environment.assetUrl(String(filename ?? '')));
  // Files Shopify hosts for every theme (vendor/qrcode.js for gift cards). The demo serves
  // stand-ins under /vendor/shopify/, because Shopify's copies only load on a real store.
  reg('shopify_asset_url', (path) => `/vendor/shopify/${String(path ?? '').replace(/^\/+/, '').replace(/[^a-z0-9._/-]/gi, '')}`);
  // Gift card codes print in groups of four: "ABCD EFGH IJKL MNOP".
  reg('format_code', (code) => String(code ?? '').replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 '));
  // Shopify's named, locale-aware date formats (date: format: 'date'). A strftime string still
  // goes to LiquidJS's own date filter.
  const liquidDate = engine.filters.date;
  const liquidDateHandler = (typeof liquidDate === 'function' ? liquidDate : liquidDate.handler) as (this: FilterThis, ...args: unknown[]) => unknown;
  reg('date', function (input, ...args) {
    const format = splitArgs(args).named.format;
    if (typeof format === 'string') return strftime(input, DATE_FORMATS[format] ?? DATE_FORMATS.date);
    return liquidDateHandler.call(this, input, ...args);
  });
  reg('inline_asset_content', (filename) => environment.assetContent(String(filename ?? '')) ?? '');
  reg('stylesheet_tag', (url, ...args) => {
    const media = splitArgs(args).named.media ?? 'all';
    return `<link href="${escapeHtml(url)}" rel="stylesheet" type="text/css" media="${escapeHtml(media)}">`;
  });
  reg('preload_tag', (url, ...args) => {
    const named = splitArgs(args).named;
    const type = named.type ? ` type="${escapeHtml(named.type)}"` : '';
    const crossorigin = named.crossorigin || named.as === 'font' ? ' crossorigin' : '';
    return `<link href="${escapeHtml(url)}" rel="preload" as="${escapeHtml(named.as ?? 'style')}"${type}${crossorigin}>`;
  });
  reg('script_tag', (url) => `<script src="${escapeHtml(url)}" type="text/javascript"></script>`);
  reg('font_face', (font, ...args) => {
    if (!(font instanceof FontDrop)) return '';
    const display = splitArgs(args).named.font_display;
    return fontFaceRule(font, typeof display === 'string' ? display : 'swap');
  });
  reg('font_modify', (font, property, value) => (font instanceof FontDrop ? font.modify(String(property), String(value)) : null));
  reg('font_url', (font) => (font instanceof FontDrop ? (font.fileUrl() ?? '') : ''));
  reg('json', (input) => safeJson(JSON.parse(JSON.stringify(input === undefined ? null : input, jsonReplacer) ?? 'null')));
  // Shopify's default keeps objects intact (LiquidJS's would unwrap drops to strings).
  reg('default', (input, fallback, ...args) => {
    const allowFalse = splitArgs(args).named.allow_false === true;
    const value = input instanceof Drop && isLiteralDrop(input) ? toValue(input) : input;
    const empty =
      value === null ||
      value === undefined ||
      (value === false && !allowFalse) ||
      value === '' ||
      (Array.isArray(value) && value.length === 0);
    return empty ? plain(fallback) : value;
  });
  reg('handleize', handleize);
  reg('handle', handleize);
  reg('color_to_rgb', (input) => {
    const color = colorOf(input);
    return color ? `rgb(${color.r}, ${color.g}, ${color.b})` : '';
  });
  reg('color_modify', (input, property, value) => colorModify(input, String(property), Number(value)));
  reg('color_mix', (input, other, weight) => colorMix(input, other, Number(weight)));
  reg('color_lighten', (input, amount) => shiftLightness(input, Number(amount)));
  reg('color_darken', (input, amount) => shiftLightness(input, -Number(amount)));
  reg('color_brightness', (input) => {
    const color = colorOf(input);
    return color ? Number(((color.r * 299 + color.g * 587 + color.b * 114) / 1000).toFixed(2)) : 0;
  });
  reg('color_extract', (input, component) => {
    const color = colorOf(input);
    if (!color) return '';
    const [h, s, l] = rgbToHsl(color.r, color.g, color.b);
    const parts: Record<string, number> = { red: color.r, green: color.g, blue: color.b, alpha: color.a, hue: Math.round(h), saturation: Math.round(s), lightness: Math.round(l) };
    return parts[String(component)] ?? '';
  });
  reg('time_tag', (input, ...args) => {
    const { positional, named } = splitArgs(args);
    const format = typeof positional[0] === 'string' ? positional[0] : '%B %-d, %Y';
    const iso = new Date(String(input ?? '')).toISOString();
    const datetime = typeof named.datetime === 'string' ? strftime(input, named.datetime) : iso;
    return `<time datetime="${escapeHtml(datetime)}">${escapeHtml(strftime(input, format))}</time>`;
  });
  reg('highlight', (input, terms) => highlight(input, terms));
  reg('link_to', (text, url, title) => `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${String(text ?? '')}</a>`);
  reg('url_escape', (input) => encodeURI(String(input ?? '')));
  reg('url_param_escape', (input) => encodeURIComponent(String(input ?? '')));
  reg('pluralize', (input, singular, plural) => (Number(input) === 1 ? singular : plural));
  reg('camelize', (input) => String(input ?? '').replace(/[-_\s]+(.)?/g, (_m, c: string) => (c ? c.toUpperCase() : '')));
  reg('default_errors', (errors) => {
    const list = Array.isArray(errors) ? errors : [];
    return list.length ? `<ul class="form-errors">${list.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>` : '';
  });
}
