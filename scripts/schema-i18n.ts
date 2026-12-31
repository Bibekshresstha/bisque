/**
 * Moves English text out of section schemas into locales/en.default.schema.json and
 * replaces it with t: keys (the theme editor translates schema labels from that file).
 * Write schemas in plain English, then run: npx tsx scripts/schema-i18n.ts
 * Idempotent: strings that are already t: keys are left alone.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const THEME = new URL('../theme/', import.meta.url);
const localePath = new URL('locales/en.default.schema.json', THEME);
type Tree = Record<string, unknown>;
const locale: Tree = JSON.parse(readFileSync(localePath, 'utf8') || '{}');

function setKey(path: string, value: string): void {
  const parts = path.split('.');
  let node = locale;
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Tree;
  node[parts[parts.length - 1]] = value;
}

const safe = (value: string) => value.replace(/[^a-z0-9_]+/gi, '_').toLowerCase();

function translate(holder: Record<string, unknown>, field: string, key: string): void {
  const value = holder[field];
  if (typeof value !== 'string' || value.startsWith('t:') || value === '') return;
  setKey(key, value);
  holder[field] = `t:${key}`;
}

type Setting = Record<string, unknown> & { type: string; id?: string; options?: Array<Record<string, unknown>> };

function settings(list: Setting[] | undefined, prefix: string): void {
  const counters: Record<string, number> = {};
  for (const setting of list ?? []) {
    const id = setting.id ? safe(setting.id) : `${setting.type}__${(counters[setting.type] = (counters[setting.type] ?? 0) + 1)}`;
    const base = `${prefix}.settings.${id}`;
    translate(setting, 'label', `${base}.label`);
    translate(setting, 'info', `${base}.info`);
    translate(setting, 'placeholder', `${base}.placeholder`);
    translate(setting, 'content', `${base}.content`);
    setting.options?.forEach((option, index) => translate(option, 'label', `${base}.options__${index + 1}.label`));
  }
}

const schemaPattern = /({%-?\s*schema\s*-?%})([\s\S]*?)({%-?\s*endschema\s*-?%})/;
let changed = 0;
for (const file of readdirSync(new URL('sections/', THEME)).filter((name) => name.endsWith('.liquid'))) {
  const url = new URL(`sections/${file}`, THEME);
  const source = readFileSync(url, 'utf8');
  const match = schemaPattern.exec(source);
  if (!match) continue;
  const schema = JSON.parse(match[2]) as Tree & { settings?: Setting[]; blocks?: Array<Tree & { settings?: Setting[] }>; presets?: Tree[] };
  const prefix = `sections.${safe(file.replace(/\.liquid$/, ''))}`;
  translate(schema, 'name', `${prefix}.name`);
  settings(schema.settings, prefix);
  for (const block of schema.blocks ?? []) {
    if (typeof block.type !== 'string' || block.type.startsWith('@')) continue;
    const blockPrefix = `${prefix}.blocks.${safe(block.type)}`;
    translate(block, 'name', `${blockPrefix}.name`);
    settings(block.settings, blockPrefix);
  }
  schema.presets?.forEach((preset, index) => translate(preset, 'name', `${prefix}.presets${index ? `__${index + 1}` : ''}.name`));
  // A function replacement, so a "$1" inside a default (such as "$120") is not read as a group.
  const next = source.replace(schemaPattern, (_all, open: string, _body: string, close: string) => `${open}\n${JSON.stringify(schema, null, 2)}\n${close}`);
  if (next !== source) {
    writeFileSync(url, next);
    changed += 1;
  }
}
// Every t: key the schemas use must exist; keys nothing uses are dropped.
const used = new Set<string>();
const collect = (value: unknown): void => {
  if (typeof value === 'string' && value.startsWith('t:')) used.add(value.slice(2));
  else if (Array.isArray(value)) value.forEach(collect);
  else if (value && typeof value === 'object') Object.values(value).forEach(collect);
};
for (const file of readdirSync(new URL('sections/', THEME)).filter((name) => name.endsWith('.liquid'))) {
  const match = schemaPattern.exec(readFileSync(new URL(`sections/${file}`, THEME), 'utf8'));
  if (match) collect(JSON.parse(match[2]));
}
for (const file of readdirSync(new URL('sections/', THEME)).filter((name) => name.endsWith('.json'))) {
  collect(JSON.parse(readFileSync(new URL(`sections/${file}`, THEME), 'utf8')));
}
collect(JSON.parse(readFileSync(new URL('config/settings_schema.json', THEME), 'utf8')));

const lookup = (path: string): unknown => path.split('.').reduce<unknown>((node, part) => (node as Tree | undefined)?.[part], locale);
const missing = [...used].filter((key) => typeof lookup(key) !== 'string');
let dropped = 0;
const prune = (node: Tree, path: string): boolean => {
  for (const [key, value] of Object.entries(node)) {
    const full = path ? `${path}.${key}` : key;
    if (value && typeof value === 'object') {
      if (prune(value as Tree, full)) delete node[key];
    } else if (!used.has(full)) {
      delete node[key];
      dropped += 1;
    }
  }
  return Object.keys(node).length === 0;
};
prune(locale, '');

writeFileSync(localePath, `${JSON.stringify(locale, null, 2)}\n`);
console.log(`Translated schema text in ${changed} section files; dropped ${dropped} unused keys.`);
if (missing.length) {
  console.error(`Missing from en.default.schema.json:\n  ${missing.join('\n  ')}`);
  process.exitCode = 1;
}
