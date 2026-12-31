import { Drop } from 'liquidjs';

/**
 * Fonts the demo can load. On Shopify every font_picker font comes from Shopify's font
 * CDN; the runner self-hosts only the families the demo store uses and falls back to
 * the setting's generic family for anything else.
 */
type Bundled = { family: string; fallback: string; files: Record<string, string>; variable?: [number, number] };

/** Static latin subsets from @fontsource (SIL OFL 1.1), copied to public/fonts by the build. */
const statics = (slug: string, weights: number[]) =>
  Object.fromEntries(weights.flatMap((weight) => [`n${weight / 100}`, `i${weight / 100}`].map((key) => [key, `/fonts/${slug}-latin-${weight}-${key[0] === 'i' ? 'italic' : 'normal'}.woff2`])));

export const BUNDLED: Record<string, Bundled> = {
  alegreya: { family: 'Alegreya', fallback: 'serif', files: statics('alegreya', [400, 500, 700]) },
  alegreya_sans: { family: 'Alegreya Sans', fallback: 'sans-serif', files: statics('alegreya-sans', [400, 500, 700]) },
};

const SERIF_HINTS = /(serif|caslon|garamond|baskerville|fraunces|lora|playfair|newsreader|bodoni|alegreya)/;

export class FontDrop extends Drop {
  readonly family: string;
  readonly fallback_families: string;
  readonly system = false;
  readonly 'system?' = false;
  readonly handle: string;

  constructor(
    readonly familyKey: string,
    readonly style: 'normal' | 'italic',
    readonly weight: number,
  ) {
    super();
    const bundled = BUNDLED[familyKey];
    this.handle = `${familyKey}_${style === 'italic' ? 'i' : 'n'}${Math.round(weight / 100)}`;
    this.family = bundled
      ? `"${bundled.family}"`
      : `"${familyKey.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}"`;
    this.fallback_families = bundled?.fallback ?? (SERIF_HINTS.test(familyKey) ? 'serif' : 'sans-serif');
  }

  override valueOf(): string {
    return this.handle;
  }

  /** The woff2 file for this variant, or null when the demo doesn't bundle it. */
  fileUrl(): string | null {
    const bundled = BUNDLED[this.familyKey];
    if (!bundled) return null;
    if (bundled.variable) {
      if (this.style === 'italic') return null;
      return this.weight >= bundled.variable[0] && this.weight <= bundled.variable[1] ? (bundled.files.n ?? null) : null;
    }
    return bundled.files[`${this.style === 'italic' ? 'i' : 'n'}${Math.round(this.weight / 100)}`] ?? null;
  }

  modify(property: string, value: string): FontDrop | null {
    if (property === 'weight') {
      const named: Record<string, number> = {
        normal: 400,
        bold: 700,
        lighter: Math.max(100, this.weight - 300),
        bolder: Math.min(900, this.weight + 300),
      };
      const parsed = named[value] ?? Number.parseInt(value.replace(/^[+-]/, ''), 10);
      if (!Number.isFinite(parsed)) return null;
      const weight = value.startsWith('+') ? this.weight + parsed : value.startsWith('-') ? this.weight - parsed : parsed;
      return new FontDrop(this.familyKey, this.style, Math.min(900, Math.max(100, weight)));
    }
    if (property === 'style') {
      const style = value === 'italic' || value === 'oblique' ? 'italic' : 'normal';
      return new FontDrop(this.familyKey, style, this.weight);
    }
    return null;
  }
}

/** "alegreya_sans_n5" -> Alegreya Sans, normal, 500. */
export function fontFromHandle(handle: string | null | undefined): FontDrop | null {
  const match = /^([a-z0-9_]+?)_([ni])(\d)$/.exec(handle ?? '');
  if (!match) return null;
  return new FontDrop(match[1], match[2] === 'i' ? 'italic' : 'normal', Number(match[3]) * 100);
}

export function fontFaceRule(font: FontDrop, display = 'swap'): string {
  const file = font.fileUrl();
  if (!file) return `/* ${font.handle} is not bundled with the demo; falls back to ${font.fallback_families} */`;
  const bundled = BUNDLED[font.familyKey];
  const weight = bundled?.variable ? `${bundled.variable[0]} ${bundled.variable[1]}` : String(font.weight);
  return `@font-face{font-family:${font.family};font-style:${font.style};font-weight:${weight};font-display:${display};src:url("${file}") format("woff2");}`;
}
