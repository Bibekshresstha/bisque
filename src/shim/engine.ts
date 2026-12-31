import { Liquid } from 'liquidjs';
import { registerShopifyFilters, type ShimEnvironment } from './filters.js';
import { registerShopifyTags } from './tags.js';

export type ShopifyEngineOptions = {
  /** Snippet name (no extension) -> Liquid source. Used by {% render %}. */
  snippets: Record<string, string>;
  /** Parsed locales/en.default.json. */
  locale: Record<string, unknown>;
  localeCode?: string;
  moneyFormat?: string;
  moneyWithCurrencyFormat?: string;
  assetUrl: (filename: string) => string;
  assetContent?: (filename: string) => string | null;
};

/** A LiquidJS engine with the Shopify-only tags, filters and objects the theme uses. */
export function createShopifyEngine(options: ShopifyEngineOptions): Liquid {
  const templates = Object.fromEntries(
    Object.entries(options.snippets).map(([name, source]) => [`${name}.liquid`, source]),
  );
  const engine = new Liquid({
    templates,
    extname: '.liquid',
    cache: true,
    strictFilters: true,
    jsTruthy: false,
    timezoneOffset: 0,
    relativeReference: false,
  });
  const environment: ShimEnvironment = {
    locale: options.locale,
    localeCode: options.localeCode ?? 'en',
    moneyFormat: options.moneyFormat ?? '${{amount}}',
    moneyWithCurrencyFormat: options.moneyWithCurrencyFormat ?? '${{amount}} USD',
    assetUrl: options.assetUrl,
    assetContent: options.assetContent ?? (() => null),
  };
  registerShopifyTags(engine);
  registerShopifyFilters(engine, environment);
  return engine;
}
