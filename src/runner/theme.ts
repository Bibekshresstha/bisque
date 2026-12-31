/** The theme's files as the runner sees them, plus schema parsing and setting defaults. */
import { createHash } from 'node:crypto';

export type SettingSchema = {
  type: string;
  id?: string;
  label?: string;
  default?: unknown;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
  visible_if?: string;
};

export type BlockSchema = { type: string; name: string; limit?: number; settings?: SettingSchema[] };

export type SectionSchema = {
  name: string;
  tag?: string;
  class?: string;
  settings?: SettingSchema[];
  blocks?: BlockSchema[];
  max_blocks?: number;
  presets?: Array<{ name: string; settings?: Record<string, unknown>; blocks?: Array<{ type: string; settings?: Record<string, unknown> }> }>;
  default?: { settings?: Record<string, unknown>; blocks?: Array<{ type: string; settings?: Record<string, unknown> }> };
};

export type TemplateSection = {
  type: string;
  disabled?: boolean;
  settings?: Record<string, unknown>;
  blocks?: Record<string, { type: string; disabled?: boolean; settings?: Record<string, unknown> }>;
  block_order?: string[];
};

export type JsonTemplate = {
  layout?: string | false;
  wrapper?: string;
  sections: Record<string, TemplateSection>;
  order: string[];
};

export type SectionGroup = JsonTemplate & { type: string; name: string };

/** Every text file of theme/, keyed by path ("sections/header.liquid"), plus asset hashes. */
export type ThemeBundle = {
  files: Record<string, string>;
  /** Asset filename -> short content hash, for ?v= cache busting. */
  assets: Record<string, string>;
};

export function contentHash(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 10);
}

/** Strips the comments Shopify allows in its JSON files (a leading /* *\/ block). */
export function parseThemeJson<T>(source: string, filename: string): T {
  const cleaned = source.replace(/^\uFEFF?\s*\/\*[\s\S]*?\*\/\s*/, '');
  try {
    return JSON.parse(cleaned) as T;
  } catch (error) {
    throw new Error(`${filename}: invalid JSON (${(error as Error).message})`, { cause: error });
  }
}

const schemaPattern = /{%-?\s*schema\s*-?%}([\s\S]*?){%-?\s*endschema\s*-?%}/;

export function parseSectionSchema(source: string, filename: string): SectionSchema {
  const match = schemaPattern.exec(source);
  if (!match) return { name: filename };
  return parseThemeJson<SectionSchema>(match[1], filename);
}

export function settingDefault(setting: SettingSchema): unknown {
  if (setting.default !== undefined) return setting.default;
  switch (setting.type) {
    case 'checkbox':
      return false;
    case 'range':
      return setting.min ?? 0;
    case 'select':
    case 'radio':
      return setting.options?.[0]?.value ?? null;
    default:
      return null;
  }
}

export const SIDEBAR_TYPES = new Set(['header', 'paragraph']);

export function defaultsFor(settings: SettingSchema[] = []): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const setting of settings) {
    if (setting.id && !SIDEBAR_TYPES.has(setting.type)) values[setting.id] = settingDefault(setting);
  }
  return values;
}

export class Theme {
  private schemas = new Map<string, SectionSchema>();
  readonly locale: Record<string, unknown>;
  readonly settingsSchema: Array<{ name: string; settings?: SettingSchema[] }>;
  readonly settingsData: Record<string, unknown>;
  readonly snippets: Record<string, string>;

  constructor(readonly bundle: ThemeBundle) {
    this.locale = parseThemeJson(this.file('locales/en.default.json') ?? '{}', 'locales/en.default.json');
    this.settingsSchema = parseThemeJson(this.file('config/settings_schema.json') ?? '[]', 'config/settings_schema.json');
    const data = parseThemeJson<{ current?: unknown; presets?: Record<string, Record<string, unknown>> }>(
      this.file('config/settings_data.json') ?? '{}',
      'config/settings_data.json',
    );
    const current = typeof data.current === 'string' ? (data.presets?.[data.current] ?? {}) : ((data.current as Record<string, unknown>) ?? {});
    this.settingsData = current;
    this.snippets = {};
    for (const [path, source] of Object.entries(bundle.files)) {
      const match = /^snippets\/(.+)\.liquid$/.exec(path);
      if (match) this.snippets[match[1]] = source;
    }
  }

  file(path: string): string | undefined {
    return this.bundle.files[path];
  }

  section(type: string): { source: string; schema: SectionSchema } | null {
    const source = this.file(`sections/${type}.liquid`);
    if (source === undefined) return null;
    let schema = this.schemas.get(type);
    if (!schema) {
      schema = parseSectionSchema(source, `sections/${type}.liquid`);
      this.schemas.set(type, schema);
    }
    return { source, schema };
  }

  template(name: string): JsonTemplate | null {
    const source = this.file(`templates/${name}.json`);
    return source === undefined ? null : parseThemeJson<JsonTemplate>(source, `templates/${name}.json`);
  }

  group(name: string): SectionGroup | null {
    const source = this.file(`sections/${name}.json`);
    return source === undefined ? null : parseThemeJson<SectionGroup>(source, `sections/${name}.json`);
  }

  layout(name: string): string | null {
    return this.file(`layout/${name}.liquid`) ?? null;
  }

  assetUrl(filename: string): string {
    const hash = this.bundle.assets[filename];
    return `/cdn/assets/${filename}${hash ? `?v=${hash}` : ''}`;
  }

  assetContent(filename: string): string | null {
    return this.file(`assets/${filename}`) ?? null;
  }

  /** Static section settings stored in settings_data.json (`current.sections`). */
  staticSection(type: string): TemplateSection | null {
    const sections = this.settingsData.sections as Record<string, TemplateSection> | undefined;
    return sections?.[type] ?? null;
  }
}
