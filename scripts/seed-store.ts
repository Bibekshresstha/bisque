/**
 * Seeds a real Shopify store with the Bisque demo store "Wedge and Wheel" (studio ceramics), so the
 * Bisque theme renders there the way the Vercel demo does. It mirrors the runner's data: the catalog
 * built by src/catalog/studio.ts from data/catalog.json, forms.json and glazes.json, the local
 * photos, posters and 3D models in media/, and data/content.json.
 *
 * Re-runnable: everything is matched by handle (or filename / alt for media) and updated, never
 * duplicated. Nothing is deleted except what productSet replaces inside a product (its variants,
 * metafields, media and collection membership are set to the demo's).
 *
 *   npm run seed:store -- --store <shop>.myshopify.com [--only products,menus] [--api-version 2026-10] [--dry-run]
 *
 * Steps, in order:
 *   definitions  the `glaze` metaobject definition (storefront read, publishable) and the bisque.*
 *                product and variant metafield definitions (storefront read), typed from the catalog
 *   glazes       one ACTIVE `glaze` entry per data/glazes.json glaze, by handle
 *   files        media/posters/*.jpg to Files under their own names (the theme reads
 *                shopify://shop_images/<name>.jpg), alt text from POSTERS
 *   collections  the catalog's manual collections, each with its image product's first photo
 *   products     productSet by handle: options, variants (price, tracked stock at the primary
 *                location, variant metafields, the variant's glaze photo), metafields, photos from
 *                media/photos and the media/models/<handle>.glb 3D model
 *   order        manual collection order and product media order, as in the catalog
 *   publish      products and collections on the Online Store
 *   pages, blog, menus   from data/content.json (blog articles get their product's photo; the
 *                demo-checkout page is the Vercel demo's own, so it is skipped, and hidden if present)
 *
 * --dry-run treats the store as empty and runs every step's planning without calling Shopify (no
 * CLI, no network): it reads the data and media from disk and prints each mutation it would send,
 * with a count and a sample input.
 *
 * Live runs call `shopify store execute`, so they need, first:
 *   shopify store auth --store <shop> --scopes write_products,write_files,write_publications,
 *     write_inventory,write_online_store_navigation,write_content,write_metaobject_definitions,write_metaobjects
 * (write_inventory also covers reading the primary location's id.) The CLI keeps the token; this
 * script never sees it.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadCatalog } from '../src/catalog/load.ts';
import type { CatalogMetafields, CatalogProduct, MetafieldValue } from '../src/catalog/types.ts';
import type { Content, MenuLink } from '../src/runner/store.ts';

const run = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), 'utf8')) as T;

const STEPS = ['definitions', 'glazes', 'files', 'collections', 'products', 'order', 'publish', 'pages', 'blog', 'menus'] as const;
type Step = (typeof STEPS)[number];

function parseArgs(argv: string[]) {
  const value = (name: string) => {
    const index = argv.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
    if (index === -1) return undefined;
    const arg = argv[index];
    return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[index + 1];
  };
  const store = value('store');
  if (!store || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(store)) {
    console.error('Usage: npm run seed:store -- --store <shop>.myshopify.com [--only step,step] [--api-version 2026-10] [--dry-run]');
    console.error(`Steps: ${STEPS.join(', ')}`);
    process.exit(2);
  }
  const only = value('only')?.split(',').map((step) => step.trim()) ?? [...STEPS];
  const unknown = only.filter((step) => !(STEPS as readonly string[]).includes(step));
  if (unknown.length) {
    console.error(`Unknown step(s): ${unknown.join(', ')}. Steps: ${STEPS.join(', ')}`);
    process.exit(2);
  }
  return { store, version: value('api-version') ?? '2026-10', only: new Set(only as Step[]), dryRun: argv.includes('--dry-run') };
}

const args = parseArgs(process.argv.slice(2));
const dry = args.dryRun;
let work: string | null = null;
let calls = 0;

/** One Admin GraphQL operation through the Shopify CLI. Retries when Shopify throttles. Never runs in a dry run. */
async function gql<T = Record<string, unknown>>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  if (dry) throw new Error('internal: a Shopify call was attempted during --dry-run');
  work ??= mkdtempSync(join(tmpdir(), 'bisque-seed-'));
  const id = ++calls;
  const queryFile = join(work, `${id}.graphql`);
  const variableFile = join(work, `${id}.vars.json`);
  const outputFile = join(work, `${id}.out.json`);
  writeFileSync(queryFile, query);
  writeFileSync(variableFile, JSON.stringify(variables));
  const cli = ['store', 'execute', '--store', args.store, '--version', args.version, '--json', '--no-color'];
  cli.push('--query-file', queryFile, '--variable-file', variableFile, '--output-file', outputFile);
  if (/^\s*mutation\b/.test(query)) cli.push('--allow-mutations');
  for (let attempt = 1; ; attempt++) {
    try {
      await run('shopify', cli, { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } });
      return JSON.parse(readFileSync(outputFile, 'utf8')) as T;
    } catch (error) {
      const stderr = String((error as { stderr?: string }).stderr ?? error);
      const message = stderr
        .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g'), '')
        .split('\n')
        .map((line) => line.replace(/^[\s│╭╰─]+|[\s│╮╯─]+$/g, ''))
        .filter((line) => line && !/^(Loading stored store auth|Executing GraphQL operation)/.test(line))
        .join('\n');
      if (attempt < 6 && /throttl|429|timed? ?out|ECONNRESET|503|502/i.test(message)) {
        await sleep(2000 * attempt);
        continue;
      }
      throw new Error(`GraphQL operation ${id} failed:\n${message}`, { cause: error });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Dry run: reads answer as an empty store, mutations are recorded and answered with placeholders
// ---------------------------------------------------------------------------------------------
const plan = new Map<string, { count: number; sample: string }>();
const uploads = new Map<string, { count: number; bytes: number }>();
let planned = 0;

const preview = (value: unknown, max = 380) => {
  const text = JSON.stringify(value) ?? '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

/** A query. In a dry run it isn't sent and `blank` (what an empty store would answer) comes back. */
async function read<T>(query: string, variables: Record<string, unknown>, blank: T): Promise<T> {
  if (dry) {
    planned++;
    return blank;
  }
  return gql<T>(query, variables);
}

/** A mutation, counted under its name (sample: what the plan shows; a string is shown as is). In a dry run it isn't sent and `fake()` answers for it. */
async function send<T>(operation: string, query: string, variables: Record<string, unknown>, fake: () => T, count = 1, sample: unknown = variables): Promise<T> {
  const entry = plan.get(operation);
  if (entry) entry.count += count;
  else plan.set(operation, { count, sample: typeof sample === 'string' ? sample : preview(sample) });
  if (dry) {
    planned++;
    return fake();
  }
  return gql<T>(query, variables);
}

const dryId = (kind: string, key: string) => `gid://shopify/${kind}/dry-run:${key}`;
/** The store's id for something an earlier step creates. A dry run stands in a placeholder; a live run stops. */
function idOf(kind: string, key: string, found: string | undefined): string {
  if (found) return found;
  if (dry) return dryId(kind, key);
  throw new Error(`${kind} ${key} is not on the store yet; run the step that creates it first`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type UserError = { field?: string[] | null; message: string; code?: string | null };
function check(label: string, payload: { userErrors?: UserError[]; mediaUserErrors?: UserError[] } | null | undefined) {
  const errors = [...(payload?.userErrors ?? []), ...(payload?.mediaUserErrors ?? [])];
  if (errors.length) throw new Error(`${label}: ${errors.map((e) => `${(e.field ?? []).join('.')} ${e.message}`.trim()).join('; ')}`);
}

const chunk = <T>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, index * size + size));

const log = (message: string) => console.log(message);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
/** Last path segment of a URL or a /cdn/... path, without the query string. */
const lastSegment = (value: string) => value.split(/[?#]/)[0].split('/').pop() ?? '';
const stemOf = (name: string) => name.replace(/\.[a-z0-9]+$/i, '');
/** Shopify keeps the upload's name, or adds _<id> when the name is taken in Files. */
const sameFile = (url: string | null | undefined, name: string) => {
  if (!url) return false;
  const stored = lastSegment(url);
  if (stored === name) return true;
  const escaped = stemOf(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}_[0-9a-f-]{6,}\\.${name.split('.').pop()}$`, 'i').test(stored);
};

// ---------------------------------------------------------------------------------------------
// Source data, exactly as the demo runner builds it
// ---------------------------------------------------------------------------------------------
const catalog = loadCatalog(root);
const content = readJson<Content>('data/content.json');
/**
 * Pages only the Vercel demo needs: demo-checkout stands in for Shopify's checkout there. A real
 * store has its own checkout, so the seed never creates these, and hides (never deletes) any copy
 * an earlier seed left behind.
 */
const DEMO_ONLY_PAGES = new Set(['demo-checkout']);
const storePagesToSeed = content.pages.filter((page) => !DEMO_ONLY_PAGES.has(page.handle));
const NS = 'bisque';
const GLAZE_TYPE = 'glaze';

/** Local files the media comes from, checked to be what their names say (Shopify names a file after its real format). */
type Local = { name: string; bytes: Buffer; mimeType: string };
function local(dir: 'photos' | 'posters' | 'models', name: string): Local {
  const path = join(root, 'media', dir, name);
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error(`media/${dir}/${name} is missing (npm run renders / npm run models make it)`);
  }
  if (name.endsWith('.jpg')) {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error(`media/${dir}/${name} is not a JPEG`);
    return { name, bytes, mimeType: 'image/jpeg' };
  }
  if (name.endsWith('.glb')) {
    if (bytes.subarray(0, 4).toString('latin1') !== 'glTF') throw new Error(`media/${dir}/${name} is not a binary glTF`);
    return { name, bytes, mimeType: 'model/gltf-binary' };
  }
  throw new Error(`media/${dir}/${name}: expected a .jpg or .glb`);
}

/**
 * Creation order for products: oldest created_at first, so Shopify's "Date, new to old" matches the
 * runner's. Ties go in reverse catalog order, so the first of them is the newest, as in the runner.
 */
const creationOrder = catalog.products
  .map((product, index) => ({ product, index }))
  .sort((a, b) => a.product.created_at.localeCompare(b.product.created_at) || b.index - a.index)
  .map((entry) => entry.product);

const GLAZE_FIELDS: Array<{ key: string; name: string; type: string; description: string; required?: boolean }> = [
  { key: 'name', name: 'Name', type: 'single_line_text_field', description: 'Glaze name, as shown on the swatch.', required: true },
  { key: 'swatch', name: 'Swatch', type: 'color', description: 'Swatch colour for the glaze picker and product cards.' },
  { key: 'finish', name: 'Finish', type: 'single_line_text_field', description: 'Surface: Glossy, Satin, Matte or Raw.' },
  { key: 'cone', name: 'Cone', type: 'single_line_text_field', description: 'Firing cone, for example Cone 6.' },
  { key: 'description', name: 'Description', type: 'multi_line_text_field', description: 'One or two sentences on how the glaze looks.' },
  { key: 'pbr', name: '3D look', type: 'json', description: 'Colours and surface values for the 3D viewer (color, pool, break, roughness, clearcoat, speckle, runs).' },
];

/** Human names for the bisque.* definitions. Types come from the catalog. */
const DEFINITION_NAMES: Record<string, { name: string; description: string }> = {
  clay_body: { name: 'Clay body', description: 'The clay the piece is thrown in, for example Speckled buff stoneware.' },
  cone: { name: 'Firing cone', description: 'How hot the piece is fired, for example Cone 6.' },
  maker: { name: 'Maker', description: 'Who threw the piece.' },
  edition: { name: 'Edition', description: 'Studio line, Small batch, One of a kind or Class.' },
  batch: { name: 'Kiln firing', description: 'The firing the piece came out of, for example Firing 41, December 2026.' },
  food_safe: { name: 'Food safe', description: 'Safe for food and drink.' },
  dishwasher_safe: { name: 'Dishwasher safe', description: 'Can go in the dishwasher.' },
  microwave_safe: { name: 'Microwave safe', description: 'Can go in the microwave.' },
  height_cm: { name: 'Height (cm)', description: 'Height of the piece in centimetres.' },
  width_cm: { name: 'Width (cm)', description: 'Widest point of the piece in centimetres.' },
  capacity_ml: { name: 'Capacity (ml)', description: 'What the piece holds, in millilitres.' },
  profile: { name: 'Form profile', description: 'JSON outline of the thrown form, drawn on the product page.' },
  class_length: { name: 'Class length', description: 'How long one class runs, for example 3 hours.' },
  class_seats: { name: 'Seats per class', description: 'How many people one class takes.' },
  class_level: { name: 'Class level', description: 'Who the class is for, for example Complete beginners.' },
};

function definitionTypes(fields: Array<CatalogMetafields | undefined>, label: string): Map<string, string> {
  const types = new Map<string, string>();
  for (const metafields of fields) {
    for (const [key, field] of Object.entries(metafields?.[NS] ?? {})) {
      const known = types.get(key);
      if (known && known !== field.type) throw new Error(`${label} ${NS}.${key} has two types in the data: ${known} and ${field.type}`);
      types.set(key, field.type);
    }
  }
  return types;
}

function metafieldValue(field: MetafieldValue): string {
  if (field.type.startsWith('list.') || field.type === 'json') return JSON.stringify(field.value);
  return String(field.value);
}

function metafieldsOf(metafields: CatalogMetafields | undefined, label: string) {
  const other = Object.keys(metafields ?? {}).filter((namespace) => namespace !== NS);
  if (other.length) throw new Error(`${label}: metafield namespace(s) ${other.join(', ')} have no definitions in this seed`);
  return Object.entries(metafields?.[NS] ?? {}).map(([key, field]) => ({ namespace: NS, key, type: field.type, value: metafieldValue(field) }));
}

// ---------------------------------------------------------------------------------------------
// Store state
// ---------------------------------------------------------------------------------------------
type StoreMedia = { id: string; alt: string | null; status: string; mediaContentType: string; image?: { url: string } | null; filename?: string };
type StoreProduct = {
  id: string;
  handle: string;
  media: { nodes: StoreMedia[] };
  variants: { nodes: Array<{ id: string; selectedOptions: Array<{ name: string; value: string }> }> };
};
const PRODUCT_FIELDS = `id handle
  media(first: 50) { nodes { id alt status mediaContentType ... on MediaImage { image { url } } ... on Model3d { filename } } }
  variants(first: 100) { nodes { id selectedOptions { name value } } }`;

async function storeProducts(): Promise<Map<string, StoreProduct>> {
  const found = new Map<string, StoreProduct>();
  let after: string | null = null;
  do {
    const data: { products: { nodes: StoreProduct[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } = await read(
      `query($after: String) { products(first: 100, after: $after) { nodes { ${PRODUCT_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
      { after },
      { products: { nodes: [], pageInfo: { hasNextPage: false, endCursor: '' } } },
    );
    for (const node of data.products.nodes) found.set(node.handle, node);
    after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
  } while (after);
  return found;
}

type StoreCollection = { id: string; handle: string; title: string; sortOrder: string; image: { url: string } | null; ruleSet: { appliedDisjunctively: boolean } | null };
async function storeCollections(): Promise<Map<string, StoreCollection>> {
  const data = await read<{ collections: { nodes: StoreCollection[] } }>(
    `{ collections(first: 250) { nodes { id handle title sortOrder image { url } ruleSet { appliedDisjunctively } } } }`,
    {},
    { collections: { nodes: [] } },
  );
  return new Map(data.collections.nodes.map((node) => [node.handle, node]));
}

async function primaryLocation(): Promise<string> {
  // location without an id is the shop's primary location. Location.id needs read_inventory (or read_locations).
  const data = await read<{ location: { id: string } | null }>(`{ location { id } }`, {}, { location: { id: dryId('Location', 'primary') } });
  if (!data.location) throw new Error('The store has no primary location for inventory.');
  return data.location.id;
}

async function onlineStorePublication(): Promise<string> {
  // Publication.name is deprecated but still the plain channel name; the catalog title ends "for Online Store".
  const data = await read<{ publications: { nodes: Array<{ id: string; name: string | null; catalog: { title: string } | null }> } }>(
    `{ publications(first: 25) { nodes { id name catalog { title } } } }`,
    {},
    { publications: { nodes: [{ id: dryId('Publication', 'online-store'), name: 'Online Store', catalog: null }] } },
  );
  const publication = data.publications.nodes.find(
    (node) => node.name === 'Online Store' || /\bfor Online Store$/.test(node.catalog?.title ?? ''),
  );
  if (!publication) throw new Error('No "Online Store" publication on this store.');
  return publication.id;
}

// ---------------------------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------------------------
type Upload = Local & { resource: 'IMAGE' | 'COLLECTION_IMAGE' | 'MODEL_3D'; kind: string };
type Target = { url: string; resourceUrl: string; parameters: Array<{ name: string; value: string }> };

/** Staged uploads: Shopify hands out upload targets, the bytes go there, the resourceUrl is the source for the mutation. */
async function stage(files: Upload[]): Promise<string[]> {
  const urls: string[] = [];
  for (const batch of chunk(files, 10)) {
    const input = batch.map((file) => ({
      filename: file.name,
      mimeType: file.mimeType,
      resource: file.resource,
      httpMethod: 'POST',
      fileSize: String(file.bytes.length),
    }));
    const staged = await send<{ stagedUploadsCreate: { stagedTargets: Target[]; userErrors: UserError[] } }>(
      'stagedUploadsCreate',
      `mutation($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`,
      { input },
      () => ({
        stagedUploadsCreate: {
          stagedTargets: input.map((entry) => ({ url: 'https://dry-run.invalid/upload', resourceUrl: `https://dry-run.invalid/staged/${entry.filename}`, parameters: [] })),
          userErrors: [],
        },
      }),
      input.length,
      input[0],
    );
    check(`staged upload ${batch.map((file) => file.name).join(', ')}`, staged.stagedUploadsCreate);
    const targets = staged.stagedUploadsCreate.stagedTargets;
    if (targets.length !== batch.length) throw new Error(`staged upload: asked for ${batch.length} targets, got ${targets.length}`);
    for (const [index, file] of batch.entries()) {
      const tally = uploads.get(file.kind) ?? { count: 0, bytes: 0 };
      uploads.set(file.kind, { count: tally.count + 1, bytes: tally.bytes + file.bytes.length });
      if (dry) continue;
      const form = new FormData();
      for (const parameter of targets[index].parameters) form.append(parameter.name, parameter.value);
      form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }), file.name);
      const response = await fetch(targets[index].url, { method: 'POST', body: form });
      if (!response.ok) throw new Error(`staged upload of ${file.name} failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
    }
    // A COLLECTION_IMAGE target's resourceUrl is only the bucket ("…googleapis.com/"): the file
    // sits at its `key` there. IMAGE and MODEL_3D targets already carry the full path.
    urls.push(
      ...targets.map((target) => {
        const key = target.parameters.find((parameter) => parameter.name === 'key')?.value;
        return key && target.resourceUrl.endsWith('/') ? `${target.resourceUrl}${key}` : target.resourceUrl;
      }),
    );
  }
  return urls;
}

// ---------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------
async function seedDefinitions() {
  await seedGlazeDefinition();
  const productTypes = definitionTypes(catalog.products.map((product) => product.metafields), 'product');
  const variantTypes = definitionTypes(catalog.products.flatMap((product) => product.variants.map((variant) => variant.metafields)), 'variant');
  for (const key of ['height_cm', 'width_cm']) if (!variantTypes.has(key)) throw new Error(`no variant in the catalog sets ${NS}.${key}`);
  await seedMetafieldDefinitions('PRODUCT', productTypes);
  await seedMetafieldDefinitions('PRODUCTVARIANT', variantTypes);
}

async function seedGlazeDefinition() {
  const extra = catalog.glazes.flatMap((glaze) => Object.keys(glaze).filter((key) => key !== 'handle' && !GLAZE_FIELDS.some((field) => field.key === key)));
  if (extra.length) throw new Error(`glazes carry field(s) the glaze definition lacks: ${[...new Set(extra)].join(', ')}`);
  type Definition = {
    id: string;
    access: { storefront: string };
    capabilities: { publishable: { enabled: boolean } };
    fieldDefinitions: Array<{ key: string; type: { name: string } }>;
  };
  const data = await read<{ metaobjectDefinitionByType: Definition | null }>(
    `query($type: String!) { metaobjectDefinitionByType(type: $type) { id access { storefront } capabilities { publishable { enabled } } fieldDefinitions { key type { name } } } }`,
    { type: GLAZE_TYPE },
    { metaobjectDefinitionByType: null },
  );
  const found = data.metaobjectDefinitionByType;
  if (!found) {
    const definition = {
      type: GLAZE_TYPE,
      name: 'Glaze',
      description: 'Studio glazes: swatch, finish, cone and the 3D viewer look. Products pick one per variant.',
      displayNameKey: 'name',
      access: { storefront: 'PUBLIC_READ' },
      capabilities: { publishable: { enabled: true } },
      fieldDefinitions: GLAZE_FIELDS,
    };
    const result = await send<{ metaobjectDefinitionCreate: { userErrors: UserError[] } }>(
      'metaobjectDefinitionCreate',
      `mutation($definition: MetaobjectDefinitionCreateInput!) { metaobjectDefinitionCreate(definition: $definition) { metaobjectDefinition { id type } userErrors { field message code } } }`,
      { definition },
      () => ({ metaobjectDefinitionCreate: { userErrors: [] } }),
    );
    check(`metaobject definition ${GLAZE_TYPE}`, result.metaobjectDefinitionCreate);
    log(`definitions: metaobject ${GLAZE_TYPE} created with ${GLAZE_FIELDS.length} fields`);
    return;
  }
  for (const field of GLAZE_FIELDS) {
    const existing = found.fieldDefinitions.find((entry) => entry.key === field.key);
    if (existing && existing.type.name !== field.type) console.warn(`  ! ${GLAZE_TYPE}.${field.key} exists as ${existing.type.name}, the seed wants ${field.type}; left as is.`);
  }
  const missing = GLAZE_FIELDS.filter((field) => !found.fieldDefinitions.some((entry) => entry.key === field.key));
  const update: Record<string, unknown> = {};
  if (missing.length) update.fieldDefinitions = missing.map((field) => ({ create: field }));
  if (found.access.storefront !== 'PUBLIC_READ') update.access = { storefront: 'PUBLIC_READ' };
  if (!found.capabilities.publishable.enabled) update.capabilities = { publishable: { enabled: true } };
  if (!Object.keys(update).length) {
    log(`definitions: metaobject ${GLAZE_TYPE} already there`);
    return;
  }
  const result = await send<{ metaobjectDefinitionUpdate: { userErrors: UserError[] } }>(
    'metaobjectDefinitionUpdate',
    `mutation($id: ID!, $definition: MetaobjectDefinitionUpdateInput!) { metaobjectDefinitionUpdate(id: $id, definition: $definition) { metaobjectDefinition { id } userErrors { field message code } } }`,
    { id: found.id, definition: update },
    () => ({ metaobjectDefinitionUpdate: { userErrors: [] } }),
  );
  check(`metaobject definition ${GLAZE_TYPE}`, result.metaobjectDefinitionUpdate);
  log(`definitions: metaobject ${GLAZE_TYPE} updated (${Object.keys(update).join(', ')})`);
}

async function seedMetafieldDefinitions(ownerType: 'PRODUCT' | 'PRODUCTVARIANT', wanted: Map<string, string>) {
  type Definition = { id: string; key: string; type: { name: string }; access: { storefront: string | null } };
  const data = await read<{ metafieldDefinitions: { nodes: Definition[] } }>(
    `query($owner: MetafieldOwnerType!, $ns: String!) { metafieldDefinitions(first: 100, ownerType: $owner, namespace: $ns) { nodes { id key type { name } access { storefront } } } }`,
    { owner: ownerType, ns: NS },
    { metafieldDefinitions: { nodes: [] } },
  );
  const existing = new Map(data.metafieldDefinitions.nodes.map((node) => [node.key, node]));
  const label = ownerType === 'PRODUCT' ? 'product' : 'variant';
  const creates: Array<Record<string, unknown>> = [];
  const opens: Array<Record<string, unknown>> = [];
  for (const [key, type] of wanted) {
    const meta = DEFINITION_NAMES[key] ?? { name: key, description: '' };
    const found = existing.get(key);
    if (!found) {
      const description = ownerType === 'PRODUCTVARIANT' ? `${meta.description} For this size of the piece.`.trim() : meta.description;
      creates.push({ namespace: NS, key, type, name: meta.name, description, ownerType, access: { storefront: 'PUBLIC_READ' } });
      continue;
    }
    if (found.type.name !== type) console.warn(`  ! ${label} ${NS}.${key} exists as ${found.type.name}, the data wants ${type}; left as is.`);
    if (found.access.storefront !== 'PUBLIC_READ') opens.push({ namespace: NS, key, ownerType, access: { storefront: 'PUBLIC_READ' } });
  }
  for (const batch of chunk(creates, 10)) {
    const fields = batch
      .map((_, index) => `d${index}: metafieldDefinitionCreate(definition: $d${index}) { createdDefinition { id key } userErrors { field message code } }`)
      .join('\n');
    const decl = batch.map((_, index) => `$d${index}: MetafieldDefinitionInput!`).join(', ');
    const vars = Object.fromEntries(batch.map((definition, index) => [`d${index}`, definition]));
    const result = await send<Record<string, { userErrors: UserError[] }>>(
      'metafieldDefinitionCreate',
      `mutation(${decl}) {\n${fields}\n}`,
      vars,
      () => Object.fromEntries(batch.map((_, index) => [`d${index}`, { userErrors: [] }])),
      batch.length,
      batch[0],
    );
    batch.forEach((definition, index) => check(`${label} definition ${NS}.${String(definition.key)}`, result[`d${index}`]));
  }
  for (const definition of opens) {
    const result = await send<{ metafieldDefinitionUpdate: { userErrors: UserError[] } }>(
      'metafieldDefinitionUpdate',
      `mutation($definition: MetafieldDefinitionUpdateInput!) { metafieldDefinitionUpdate(definition: $definition) { updatedDefinition { id } userErrors { field message code } } }`,
      { definition },
      () => ({ metafieldDefinitionUpdate: { userErrors: [] } }),
    );
    check(`${label} definition ${NS}.${String(definition.key)} storefront access`, result.metafieldDefinitionUpdate);
  }
  const already = wanted.size - creates.length;
  log(`definitions: ${label} ${NS}.* ${wanted.size} wanted (${[...wanted.keys()].join(', ')}): ${creates.length} created, ${already} already there, ${opens.length} opened to the storefront`);
}

async function seedGlazes() {
  const value = (glaze: (typeof catalog.glazes)[number], key: string) => {
    const raw = (glaze as Record<string, unknown>)[key];
    return typeof raw === 'string' ? raw : JSON.stringify(raw);
  };
  for (const batch of chunk(catalog.glazes, 10)) {
    const fields = batch
      .map((_, index) => `g${index}: metaobjectUpsert(handle: $h${index}, metaobject: $m${index}) { metaobject { id handle } userErrors { field message code } }`)
      .join('\n');
    const decl = batch.map((_, index) => `$h${index}: MetaobjectHandleInput!, $m${index}: MetaobjectUpsertInput!`).join(', ');
    const entries = batch.map((glaze) => ({
      handle: { type: GLAZE_TYPE, handle: glaze.handle },
      metaobject: {
        fields: GLAZE_FIELDS.map((field) => ({ key: field.key, value: value(glaze, field.key) })),
        capabilities: { publishable: { status: 'ACTIVE' } },
      },
    }));
    const vars = Object.fromEntries(entries.flatMap((entry, index) => [[`h${index}`, entry.handle], [`m${index}`, entry.metaobject]]));
    const result = await send<Record<string, { userErrors: UserError[] }>>(
      'metaobjectUpsert',
      `mutation(${decl}) {\n${fields}\n}`,
      vars,
      () => Object.fromEntries(batch.map((_, index) => [`g${index}`, { userErrors: [] }])),
      batch.length,
      entries[0],
    );
    batch.forEach((glaze, index) => check(`glaze ${glaze.handle}`, result[`g${index}`]));
  }
  log(`glazes: ${catalog.glazes.length} ${GLAZE_TYPE} entries set, ACTIVE (${catalog.glazes.map((glaze) => glaze.handle).join(', ')})`);
}

async function findFile(name: string): Promise<{ id: string; alt: string | null } | null> {
  const data = await read<{ files: { nodes: Array<{ id: string; alt: string | null; image?: { url: string } | null }> } }>(
    `query($q: String!) { files(first: 50, query: $q) { nodes { id alt ... on MediaImage { image { url } } } } }`,
    { q: `filename:${stemOf(name)}*` },
    { files: { nodes: [] } },
  );
  // Exact stored filename only, so shelf_<uuid>.jpg or shelf.png never count as shelf.jpg.
  return data.files.nodes.find((node) => node.image?.url && lastSegment(node.image.url) === name) ?? null;
}

async function seedFiles() {
  const posters = Object.entries(catalog.files).map(([stem, image]) => {
    const name = `${stem}.jpg`;
    if (lastSegment(image.src) !== name) throw new Error(`poster ${stem}: the catalog points at ${image.src}, the theme reads shop_images/${name}`);
    return { name, alt: image.alt };
  });
  const missing: Array<{ name: string; alt: string }> = [];
  const alts: Array<{ id: string; alt: string }> = [];
  for (const poster of posters) {
    const found = await findFile(poster.name);
    if (!found) missing.push(poster);
    else if (found.alt !== poster.alt) alts.push({ id: found.id, alt: poster.alt });
  }
  if (alts.length) {
    const result = await send<{ fileUpdate: { userErrors: UserError[] } }>(
      'fileUpdate',
      `mutation($files: [FileUpdateInput!]!) { fileUpdate(files: $files) { files { id } userErrors { field message code } } }`,
      { files: alts },
      () => ({ fileUpdate: { userErrors: [] } }),
      alts.length,
      alts[0],
    );
    check('poster alt text', result.fileUpdate);
  }
  const sources = await stage(missing.map((poster) => ({ ...local('posters', poster.name), resource: 'IMAGE' as const, kind: 'poster' })));
  const ids: string[] = [];
  for (const batch of chunk(missing.map((poster, index) => ({ ...poster, source: sources[index] })), 10)) {
    const files = batch.map((poster) => ({
      originalSource: poster.source,
      filename: poster.name,
      alt: poster.alt,
      contentType: 'IMAGE',
      duplicateResolutionMode: 'RAISE_ERROR',
    }));
    const created = await send<{ fileCreate: { files: Array<{ id: string }>; userErrors: UserError[] } }>(
      'fileCreate',
      `mutation($files: [FileCreateInput!]!) { fileCreate(files: $files) { files { id } userErrors { field message code } } }`,
      { files },
      () => ({ fileCreate: { files: batch.map((poster) => ({ id: dryId('MediaImage', poster.name) })), userErrors: [] } }),
      files.length,
      files[0],
    );
    check(`posters ${batch.map((poster) => poster.name).join(', ')}`, created.fileCreate);
    ids.push(...created.fileCreate.files.map((file) => file.id));
  }
  if (!dry) for (const [index, id] of ids.entries()) await waitForFile(id, missing[index].name);
  log(`files: ${posters.length} posters, ${missing.length} uploaded, ${alts.length} alt texts fixed, ${posters.length - missing.length - alts.length} already right`);
}

async function waitForFile(id: string, name: string) {
  for (let attempt = 0; ; attempt++) {
    const data = await gql<{ node: { fileStatus: string; image: { url: string } | null; fileErrors: Array<{ message: string }> } | null }>(
      `query($id: ID!) { node(id: $id) { ... on MediaImage { fileStatus image { url } fileErrors { message } } } }`,
      { id },
    );
    const file = data.node;
    if (file?.fileStatus === 'FAILED') throw new Error(`file ${name} failed: ${file.fileErrors.map((e) => e.message).join('; ')}`);
    if (file?.fileStatus === 'READY' && file.image) {
      const stored = lastSegment(file.image.url);
      if (stored !== name) throw new Error(`file ${name} was stored as ${stored}; the theme's shopify://shop_images/${name} won't find it`);
      return;
    }
    if (attempt > 20) throw new Error(`file ${name} still ${file?.fileStatus ?? 'missing'} after waiting`);
    await sleep(3000);
  }
}

async function seedCollections() {
  const existing = await storeCollections();
  const smart = catalog.collections.filter((collection) => existing.get(collection.handle)?.ruleSet);
  if (smart.length) throw new Error(`smart collection(s) on the store where the demo needs manual ones: ${smart.map((c) => c.handle).join(', ')}`);
  // An image only where the store has none, from the collection's image product's first photo.
  const needImage = catalog.collections.filter((collection) => collection.image && !existing.get(collection.handle)?.image);
  const sources = await stage(
    needImage.map((collection) => ({ ...local('photos', lastSegment(collection.image!.src)), resource: 'COLLECTION_IMAGE' as const, kind: 'collection image' })),
  );
  const imageSource = new Map(needImage.map((collection, index) => [collection.handle, sources[index]]));
  let created = 0;
  let updated = 0;
  for (const collection of catalog.collections) {
    const found = existing.get(collection.handle);
    const source = imageSource.get(collection.handle);
    const input = {
      title: collection.title,
      handle: collection.handle,
      descriptionHtml: collection.description_html,
      sortOrder: 'MANUAL',
      ...(source && collection.image ? { image: { src: source, altText: collection.image.alt } } : {}),
    };
    if (!found) {
      const result = await send<{ collectionCreate: { userErrors: UserError[] } }>(
        'collectionCreate',
        `mutation($c: CollectionCreateInput!) { collectionCreate(collection: $c) { collection { id handle } userErrors { field message } } }`,
        { c: input },
        () => ({ collectionCreate: { userErrors: [] } }),
      );
      check(`collection ${collection.handle}`, result.collectionCreate);
      created++;
    } else {
      const result = await send<{ collectionUpdate: { userErrors: UserError[] } }>(
        'collectionUpdate',
        `mutation($c: CollectionUpdateInput!) { collectionUpdate(collection: $c) { collection { id } userErrors { field message } } }`,
        { c: { id: found.id, ...input } },
        () => ({ collectionUpdate: { userErrors: [] } }),
      );
      check(`collection ${collection.handle}`, result.collectionUpdate);
      updated++;
    }
  }
  log(`collections: ${catalog.collections.length} (${catalog.collections.map((c) => c.handle).join(', ')}): ${created} created, ${updated} updated, ${needImage.length} images uploaded`);
}

/** The product's media in catalog order: photos, then the 3D model. */
type WantedMedia = { key: string; imageId: number | null; name: string; alt: string; contentType: 'IMAGE' | 'MODEL_3D' };
function wantedMedia(product: CatalogProduct): WantedMedia[] {
  return product.media.map((entry) =>
    entry.kind === 'image'
      ? { key: `image ${entry.image.id}`, imageId: entry.image.id, name: lastSegment(entry.image.src), alt: entry.image.alt, contentType: 'IMAGE' as const }
      : { key: 'model', imageId: null, name: lastSegment(entry.src), alt: entry.alt, contentType: 'MODEL_3D' as const },
  );
}

/** Which of the store's media is which wanted item: by filename first, then by alt text. Each store media is used once. */
function matchMedia(wanted: WantedMedia[], nodes: StoreMedia[]): Map<WantedMedia, StoreMedia> {
  const matched = new Map<WantedMedia, StoreMedia>();
  const used = new Set<string>();
  const byName = (item: WantedMedia, node: StoreMedia) =>
    item.contentType === 'IMAGE' ? node.mediaContentType === 'IMAGE' && sameFile(node.image?.url, item.name) : node.mediaContentType === 'MODEL_3D' && node.filename === item.name;
  const byAlt = (item: WantedMedia, node: StoreMedia) => node.mediaContentType === item.contentType && node.alt === item.alt;
  for (const test of [byName, byAlt]) {
    for (const item of wanted) {
      if (matched.has(item)) continue;
      const node = nodes.find((entry) => !used.has(entry.id) && test(item, entry));
      if (node) {
        matched.set(item, node);
        used.add(node.id);
      }
    }
  }
  return matched;
}

type FileSet = { id?: string; originalSource?: string; filename?: string; alt: string; contentType?: 'IMAGE' | 'MODEL_3D' };
/** productSet files: media already on the product by id, the rest uploaded from media/photos and media/models. */
async function mediaInput(product: CatalogProduct, found: StoreProduct | undefined) {
  const wanted = wantedMedia(product);
  const matched = matchMedia(wanted, found?.media.nodes ?? []);
  const fresh = wanted.filter((item) => !matched.has(item));
  const sources = await stage(
    fresh.map((item) =>
      item.contentType === 'IMAGE'
        ? { ...local('photos', item.name), resource: 'IMAGE' as const, kind: 'photo' }
        : { ...local('models', item.name), resource: 'MODEL_3D' as const, kind: 'model' },
    ),
  );
  const source = new Map(fresh.map((item, index) => [item, sources[index]]));
  const files: FileSet[] = wanted.map((item) => {
    const media = matched.get(item);
    return media ? { id: media.id, alt: item.alt } : { originalSource: source.get(item)!, filename: item.name, alt: item.alt, contentType: item.contentType };
  });
  const byImageId = new Map(wanted.flatMap((item, index) => (item.imageId === null ? [] : [[item.imageId, files[index]] as const])));
  const dropped = (found?.media.nodes.length ?? 0) - matched.size;
  return { files, byImageId, reused: matched.size, uploaded: fresh.length, dropped };
}

function productInput(product: CatalogProduct, found: StoreProduct | undefined, media: Awaited<ReturnType<typeof mediaInput>>, collectionIds: string[], locationId: string) {
  const variantId = (values: string[]) =>
    found?.variants.nodes.find((variant) =>
      product.options.every((option, index) => variant.selectedOptions.find((s) => s.name === option.name)?.value === values[index]),
    )?.id;
  // A class is a seat, not a parcel: tracked stock is the seats left, nothing ships.
  const ships = product.type !== 'Class';
  return {
    handle: product.handle,
    title: product.title,
    descriptionHtml: product.description_html,
    vendor: product.vendor,
    productType: product.type,
    tags: product.tags,
    status: 'ACTIVE',
    collections: collectionIds,
    productOptions: product.options.map((option, index) => ({
      name: option.name,
      position: index + 1,
      values: option.values.map((name) => ({ name })),
    })),
    files: media.files,
    metafields: metafieldsOf(product.metafields, product.handle),
    variants: product.variants.map((variant, index) => {
      const id = variantId(variant.options);
      if (variant.inventory_quantity === undefined) throw new Error(`${product.handle} / ${variant.title}: the catalog has no stock quantity`);
      const file = variant.image_id === null ? undefined : media.byImageId.get(variant.image_id);
      if (variant.image_id !== null && !file) throw new Error(`${product.handle} / ${variant.title}: its image ${variant.image_id} is not one of the product's photos`);
      return {
        ...(id ? { id } : {}),
        optionValues: product.options.map((option, optionIndex) => ({ optionName: option.name, name: variant.options[optionIndex] })),
        price: (variant.price / 100).toFixed(2),
        compareAtPrice: variant.compare_at_price ? (variant.compare_at_price / 100).toFixed(2) : null,
        sku: variant.sku,
        position: index + 1,
        taxable: true,
        inventoryPolicy: 'DENY',
        inventoryItem: { tracked: true, requiresShipping: ships },
        inventoryQuantities: [{ locationId, name: 'available', quantity: variant.inventory_quantity }],
        metafields: metafieldsOf(variant.metafields, `${product.handle} / ${variant.title}`),
        // The same FileSetInput as in the product's files, which is how productSet links the two.
        ...(file ? { file } : {}),
      };
    }),
  };
}

async function seedProducts() {
  const existing = await storeProducts();
  const onStore = await storeCollections();
  const locationId = await primaryLocation();
  const known = new Set(catalog.collections.map((collection) => collection.handle));
  let created = 0;
  let updated = 0;
  let reused = 0;
  let dropped = 0;
  for (const product of creationOrder) {
    const found = existing.get(product.handle);
    const collectionIds = product.collections.map((handle) => {
      if (!known.has(handle)) throw new Error(`product ${product.handle}: collection ${handle} is not one of the catalog's collections`);
      return idOf('Collection', handle, onStore.get(handle)?.id);
    });
    const media = await mediaInput(product, found);
    reused += media.reused;
    dropped += media.dropped;
    const input = productInput(product, found, media, collectionIds, locationId);
    const sample = preview(
      {
        handle: input.handle,
        productType: input.productType,
        collections: input.collections,
        productOptions: input.productOptions.map((option) => `${option.name}: ${option.values.map((value) => value.name).join(' | ')}`),
        files: input.files.map((file) => `${file.contentType ?? 'existing'} ${file.filename ?? file.id}`),
        metafields: input.metafields.map((field) => `${field.key}=${field.value.slice(0, 24)}`),
        variants: input.variants.length,
        firstVariant: input.variants[0],
      },
      1400,
    );
    if (dry) {
      const stock = input.variants.map((variant) => variant.inventoryQuantities[0].quantity).join('+');
      const models = input.files.filter((file) => file.contentType === 'MODEL_3D').length;
      const linked = input.variants.filter((variant) => 'file' in variant).length;
      const sized = input.variants.filter((variant) => variant.metafields.length).length;
      log(
        `  ${product.handle}: ${product.type}, ${plural(input.variants.length, 'variant')} (stock ${stock}, ${linked} with a photo${sized ? `, ${sized} with size metafields` : ''}), ` +
          `${plural(input.files.length - models, 'photo')} + ${plural(models, 'model')}, ${plural(input.metafields.length, 'metafield')}, in ${product.collections.join(', ')}`,
      );
    }
    const result = await send<{ productSet: { product: StoreProduct | null; userErrors: UserError[] } }>(
      'productSet',
      `mutation($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
        productSet(input: $input, identifier: $identifier, synchronous: true) {
          product { ${PRODUCT_FIELDS} }
          userErrors { field message code }
        }
      }`,
      { input, identifier: { handle: product.handle } },
      () => ({ productSet: { product: { id: dryId('Product', product.handle), handle: product.handle, media: { nodes: [] }, variants: { nodes: [] } }, userErrors: [] } }),
      1,
      sample,
    );
    check(`product ${product.handle}`, result.productSet);
    if (found) updated++;
    else created++;
    if (!dry) process.stdout.write('.');
  }
  if (!dry) process.stdout.write('\n');
  const variants = catalog.products.reduce((sum, product) => sum + product.variants.length, 0);
  log(`products: ${catalog.products.length} (${variants} variants): ${created} created, ${updated} updated; media ${reused} kept, ${dropped} extra removed`);
  if (!dry) await waitForMedia();
}

async function waitForMedia() {
  for (let attempt = 0; ; attempt++) {
    const products = await storeProducts();
    const pending = catalog.products.flatMap((product) =>
      (products.get(product.handle)?.media.nodes ?? []).filter((media) => media.status !== 'READY').map((media) => `${product.handle} ${media.mediaContentType} ${media.status}`),
    );
    const failed = pending.filter((entry) => entry.endsWith('FAILED'));
    if (failed.length) throw new Error(`product media failed: ${failed.join(', ')}`);
    if (!pending.length) {
      log('products: all media ready');
      return;
    }
    if (attempt > 45) throw new Error(`product media still processing: ${pending.join(', ')}`);
    await sleep(4000);
  }
}

async function collectionProducts(id: string, handle: string): Promise<Array<{ id: string; handle: string }>> {
  // A dry run assumes productSet appended each product as it was created.
  const blank = creationOrder.filter((product) => product.collections.includes(handle)).map((product) => ({ id: dryId('Product', product.handle), handle: product.handle }));
  const data = await read<{ collection: { products: { nodes: Array<{ id: string; handle: string }> } } }>(
    `query($id: ID!) { collection(id: $id) { products(first: 250, sortKey: COLLECTION_DEFAULT) { nodes { id handle } } } }`,
    { id },
    { collection: { products: { nodes: blank } } },
  );
  return data.collection.products.nodes;
}

async function seedOrder() {
  const onStore = await storeCollections();
  for (const collection of catalog.collections) {
    const id = idOf('Collection', collection.handle, onStore.get(collection.handle)?.id);
    const current = await collectionProducts(id, collection.handle);
    const missing = collection.products.filter((handle) => !current.some((entry) => entry.handle === handle));
    if (missing.length) throw new Error(`collection ${collection.handle} lacks ${missing.join(', ')}; run the products step first`);
    const extra = current.filter((entry) => !collection.products.includes(entry.handle)).map((entry) => entry.handle);
    if (extra.length) console.warn(`  ! ${collection.handle} also holds ${extra.join(', ')} (not in the demo; left alone)`);
    const wanted = collection.products.map((handle) => current.find((entry) => entry.handle === handle)!);
    if (wanted.every((entry, index) => current[index]?.id === entry.id)) {
      log(`order: ${collection.handle} already in demo order`);
      continue;
    }
    const result = await send<{ collectionReorderProducts: { job: { id: string } | null; userErrors: UserError[] } }>(
      'collectionReorderProducts',
      `mutation($id: ID!, $moves: [MoveInput!]!) { collectionReorderProducts(id: $id, moves: $moves) { job { id done } userErrors { field message } } }`,
      { id, moves: wanted.map((entry, index) => ({ id: entry.id, newPosition: String(index) })) },
      () => ({ collectionReorderProducts: { job: null, userErrors: [] } }),
    );
    check(`order ${collection.handle}`, result.collectionReorderProducts);
    if (dry) {
      log(`order: ${collection.handle} would be reordered to ${collection.products.join(', ')}`);
      continue;
    }
    await waitForJob(result.collectionReorderProducts.job);
    const after = await collectionProducts(id, collection.handle);
    const ok = wanted.every((entry, index) => after[index]?.id === entry.id);
    log(`order: ${collection.handle} ${ok ? 'reordered to the demo order' : 'reorder sent, not yet applied (re-run --only order)'}`);
  }

  // Product media: photos in catalog order, then the model (productSet may keep an existing order).
  const products = await storeProducts();
  let reordered = 0;
  for (const product of catalog.products) {
    const found = products.get(product.handle);
    if (!found) continue;
    const wanted = wantedMedia(product);
    const matched = matchMedia(wanted, found.media.nodes);
    if (matched.size !== wanted.length) {
      console.warn(`  ! ${product.handle}: ${wanted.length - matched.size} of its media are not on the store; re-run --only products`);
      continue;
    }
    const ids = wanted.map((item) => matched.get(item)!.id);
    const now = found.media.nodes.map((node) => node.id).filter((id) => ids.includes(id));
    if (ids.every((id, index) => now[index] === id)) continue;
    const result = await send<{ productReorderMedia: { job: { id: string } | null; mediaUserErrors: UserError[] } }>(
      'productReorderMedia',
      `mutation($id: ID!, $moves: [MoveInput!]!) { productReorderMedia(id: $id, moves: $moves) { job { id done } mediaUserErrors { field message code } } }`,
      { id: found.id, moves: ids.map((id, index) => ({ id, newPosition: String(index) })) },
      () => ({ productReorderMedia: { job: null, mediaUserErrors: [] } }),
    );
    check(`media order ${product.handle}`, result.productReorderMedia);
    await waitForJob(result.productReorderMedia.job);
    reordered++;
  }
  log(dry ? 'order: product media order is checked against the live store (nothing to check in a dry run)' : `order: media reordered on ${reordered} products`);
}

async function waitForJob(job: { id: string } | null) {
  for (let attempt = 0; job && !dry && attempt < 30; attempt++) {
    const status = await gql<{ job: { done: boolean } | null }>(`query($id: ID!) { job(id: $id) { done } }`, { id: job.id });
    if (!status.job || status.job.done) return;
    await sleep(2000);
  }
}

async function seedPublish() {
  const publicationId = await onlineStorePublication();
  const products = await storeProducts();
  const onStore = await storeCollections();
  const targets = [
    ...catalog.products.map((product) => idOf('Product', product.handle, products.get(product.handle)?.id)),
    ...catalog.collections.map((collection) => idOf('Collection', collection.handle, onStore.get(collection.handle)?.id)),
  ];
  const status = await read<{ nodes: Array<{ id: string; publishedOnPublication: boolean } | null> }>(
    `query($ids: [ID!]!, $pub: ID!) { nodes(ids: $ids) { id ... on Product { publishedOnPublication(publicationId: $pub) } ... on Collection { publishedOnPublication(publicationId: $pub) } } }`,
    { ids: targets, pub: publicationId },
    { nodes: targets.map((id) => ({ id, publishedOnPublication: false })) },
  );
  const unpublished = status.nodes.filter((node) => node && !node.publishedOnPublication).map((node) => node!.id);
  for (const batch of chunk(unpublished, 10)) {
    const fields = batch
      .map((_, index) => `p${index}: publishablePublish(id: $id${index}, input: [{ publicationId: $pub }]) { userErrors { field message } }`)
      .join('\n');
    const decl = [...batch.map((_, index) => `$id${index}: ID!`), '$pub: ID!'].join(', ');
    const vars = { pub: publicationId, ...Object.fromEntries(batch.map((id, index) => [`id${index}`, id])) };
    const result = await send<Record<string, { userErrors: UserError[] }>>(
      'publishablePublish',
      `mutation(${decl}) {\n${fields}\n}`,
      vars,
      () => Object.fromEntries(batch.map((_, index) => [`p${index}`, { userErrors: [] }])),
      batch.length,
      { id: batch[0], input: [{ publicationId }] },
    );
    batch.forEach((id, index) => check(`publish ${id}`, result[`p${index}`]));
  }
  log(`publish: ${catalog.products.length} products and ${catalog.collections.length} collections on the Online Store, ${unpublished.length} newly published`);

  // A new store comes with an empty "Home page" collection (handle frontpage) on the Online Store, so
  // /collections would list it next to the demo's. Take it off the channel; never delete it.
  const frontpage = onStore.get('frontpage');
  if (frontpage && !catalog.collections.some((collection) => collection.handle === 'frontpage')) {
    const state = await read<{ collection: { productsCount: { count: number }; publishedOnPublication: boolean } }>(
      `query($id: ID!, $pub: ID!) { collection(id: $id) { productsCount { count } publishedOnPublication(publicationId: $pub) } }`,
      { id: frontpage.id, pub: publicationId },
      { collection: { productsCount: { count: 0 }, publishedOnPublication: false } },
    );
    if (state.collection.publishedOnPublication && state.collection.productsCount.count === 0) {
      const result = await send<{ publishableUnpublish: { userErrors: UserError[] } }>(
        'publishableUnpublish',
        `mutation($id: ID!, $pub: ID!) { publishableUnpublish(id: $id, input: [{ publicationId: $pub }]) { userErrors { field message } } }`,
        { id: frontpage.id, pub: publicationId },
        () => ({ publishableUnpublish: { userErrors: [] } }),
      );
      check('unpublish frontpage', result.publishableUnpublish);
      log('publish: the empty default "Home page" collection is off the Online Store');
    }
  }
}

async function storePages() {
  const data = await read<{ pages: { nodes: Array<{ id: string; handle: string }> } }>(`{ pages(first: 250) { nodes { id handle } } }`, {}, { pages: { nodes: [] } });
  return new Map(data.pages.nodes.map((node) => [node.handle, node.id]));
}

async function seedPages() {
  const existing = await storePages();
  let created = 0;
  let updated = 0;
  for (const handle of DEMO_ONLY_PAGES) {
    const id = existing.get(handle);
    if (!id) continue;
    const result = await send<{ pageUpdate: { userErrors: UserError[] } }>(
      'pageUpdate',
      `mutation($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { id } userErrors { field message code } } }`,
      { id, page: { isPublished: false } },
      () => ({ pageUpdate: { userErrors: [] } }),
    );
    check(`page ${handle}`, result.pageUpdate);
    log(`pages: ${handle} is for the Vercel demo only, so it is hidden here (unpublished, not deleted)`);
  }
  for (const page of storePagesToSeed) {
    const input = {
      title: page.title,
      handle: page.handle,
      body: page.content_html,
      templateSuffix: page.template_suffix || null,
      isPublished: true,
    };
    const id = existing.get(page.handle);
    if (id) {
      const result = await send<{ pageUpdate: { userErrors: UserError[] } }>(
        'pageUpdate',
        `mutation($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { id } userErrors { field message code } } }`,
        { id, page: input },
        () => ({ pageUpdate: { userErrors: [] } }),
      );
      check(`page ${page.handle}`, result.pageUpdate);
      updated++;
    } else {
      const result = await send<{ pageCreate: { userErrors: UserError[] } }>(
        'pageCreate',
        `mutation($page: PageCreateInput!) { pageCreate(page: $page) { page { id } userErrors { field message code } } }`,
        { page: input },
        () => ({ pageCreate: { userErrors: [] } }),
      );
      check(`page ${page.handle}`, result.pageCreate);
      created++;
    }
  }
  log(`pages: ${storePagesToSeed.length} (${storePagesToSeed.map((page) => page.handle).join(', ')}): ${created} created, ${updated} updated`);
}

async function storeBlogs() {
  const data = await read<{ blogs: { nodes: Array<{ id: string; handle: string }> } }>(`{ blogs(first: 50) { nodes { id handle } } }`, {}, { blogs: { nodes: [] } });
  return new Map(data.blogs.nodes.map((node) => [node.handle, node.id]));
}

async function seedBlog() {
  const blogs = await storeBlogs();
  const products = await storeProducts();
  /** The Shopify CDN URL of a product's first photo, which the article image is taken from. */
  const photoUrl = (handle: string): { url: string; alt: string } | undefined => {
    const product = catalog.products.find((entry) => entry.handle === handle);
    const image = product?.images[0];
    if (!image) throw new Error(`article image: no product "${handle}" with a photo`);
    const name = lastSegment(image.src);
    const node = products.get(handle)?.media.nodes.find((entry) => sameFile(entry.image?.url, name) || entry.alt === image.alt);
    const url = node?.image?.url ?? (dry ? `https://cdn.shopify.com/dry-run/${name}` : undefined);
    return url ? { url, alt: image.alt } : undefined;
  };
  for (const [handle, blog] of Object.entries(content.blogs)) {
    let blogId = blogs.get(handle);
    if (!blogId) {
      const result = await send<{ blogCreate: { blog: { id: string } | null; userErrors: UserError[] } }>(
        'blogCreate',
        `mutation($blog: BlogCreateInput!) { blogCreate(blog: $blog) { blog { id } userErrors { field message code } } }`,
        { blog: { title: blog.title, handle, commentPolicy: 'CLOSED' } },
        () => ({ blogCreate: { blog: { id: dryId('Blog', handle) }, userErrors: [] } }),
      );
      check(`blog ${handle}`, result.blogCreate);
      blogId = result.blogCreate.blog!.id;
      log(`blog: ${handle} created`);
    } else {
      const result = await send<{ blogUpdate: { userErrors: UserError[] } }>(
        'blogUpdate',
        `mutation($id: ID!, $blog: BlogUpdateInput!) { blogUpdate(id: $id, blog: $blog) { blog { id } userErrors { field message code } } }`,
        { id: blogId, blog: { title: blog.title, commentPolicy: 'CLOSED' } },
        () => ({ blogUpdate: { userErrors: [] } }),
      );
      check(`blog ${handle}`, result.blogUpdate);
    }
    const data = await read<{ blog: { articles: { nodes: Array<{ id: string; handle: string; image: { url: string } | null }> } } }>(
      `query($id: ID!) { blog(id: $id) { articles(first: 250) { nodes { id handle image { url } } } } }`,
      { id: blogId },
      { blog: { articles: { nodes: [] } } },
    );
    const articles = new Map(data.blog.articles.nodes.map((node) => [node.handle, node]));
    let created = 0;
    let updated = 0;
    for (const article of blog.articles) {
      const found = articles.get(article.handle);
      const photo = article.image_product && !found?.image ? photoUrl(article.image_product) : undefined;
      if (article.image_product && !found?.image && !photo) console.warn(`  ! article ${article.handle}: ${article.image_product} has no photo on the store yet; image left out (run products first)`);
      const input = {
        title: article.title,
        handle: article.handle,
        body: article.content_html,
        summary: `<p>${article.excerpt}</p>`,
        author: { name: article.author },
        tags: article.tags,
        isPublished: true,
        publishDate: article.published_at,
        ...(photo ? { image: { url: photo.url, altText: photo.alt } } : {}),
      };
      if (found) {
        const result = await send<{ articleUpdate: { userErrors: UserError[] } }>(
          'articleUpdate',
          `mutation($id: ID!, $article: ArticleUpdateInput!) { articleUpdate(id: $id, article: $article) { article { id } userErrors { field message code } } }`,
          { id: found.id, article: input },
          () => ({ articleUpdate: { userErrors: [] } }),
        );
        check(`article ${article.handle}`, result.articleUpdate);
        updated++;
      } else {
        const result = await send<{ articleCreate: { userErrors: UserError[] } }>(
          'articleCreate',
          `mutation($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id } userErrors { field message code } } }`,
          { article: { ...input, blogId } },
          () => ({ articleCreate: { userErrors: [] } }),
        );
        check(`article ${article.handle}`, result.articleCreate);
        created++;
      }
    }
    log(`blog: ${handle} has ${blog.articles.length} demo articles (${created} created, ${updated} updated)`);
  }
}

type MenuItem = { title: string; type: string; resourceId?: string; url?: string; items: MenuItem[] };
type StoreMenuItem = { title: string; type: string; resourceId: string | null; url: string | null; items?: StoreMenuItem[] };

async function seedMenus() {
  const collections = await storeCollections();
  const pages = await storePages();
  const blogs = await storeBlogs();
  // What the seed itself creates, so a dry run can point menu links at it before it exists.
  const lookup: Record<string, { type: string; kind: string; ids: Map<string, string>; seeded: Set<string> }> = {
    collections: {
      type: 'COLLECTION',
      kind: 'Collection',
      ids: new Map([...collections].map(([key, value]) => [key, value.id])),
      seeded: new Set(catalog.collections.map((collection) => collection.handle)),
    },
    pages: { type: 'PAGE', kind: 'Page', ids: pages, seeded: new Set(storePagesToSeed.map((page) => page.handle)) },
    blogs: { type: 'BLOG', kind: 'Blog', ids: blogs, seeded: new Set(Object.keys(content.blogs)) },
  };
  const toItem = (link: MenuLink): MenuItem => {
    const items = (link.links ?? []).map(toItem);
    const url = new URL(link.url, 'https://store.invalid');
    const [, kind, handle] = url.pathname.split('/');
    const plain = !url.search && !url.hash;
    if (url.pathname === '/' && plain) return { title: link.title, type: 'FRONTPAGE', items };
    if (url.pathname === '/collections/all' && plain) return { title: link.title, type: 'CATALOG', items };
    if (url.pathname === '/search' && plain) return { title: link.title, type: 'SEARCH', items };
    const target = lookup[kind];
    const resourceId = target?.ids.get(handle ?? '') ?? (dry && target?.seeded.has(handle ?? '') ? dryId(target.kind, handle) : undefined);
    if (plain && target && resourceId && url.pathname.split('/').length === 3) return { title: link.title, type: target.type, resourceId, items };
    if (plain && target && !resourceId) throw new Error(`menu link "${link.title}" points at ${link.url}, which the store doesn't have`);
    return { title: link.title, type: 'HTTP', url: link.url, items };
  };
  const data = await read<{ menus: { nodes: Array<{ id: string; handle: string; title: string; items: StoreMenuItem[] }> } }>(
    `{ menus(first: 50) { nodes { id handle title items { title type resourceId url items { title type resourceId url items { title type resourceId url } } } } } }`,
    {},
    { menus: { nodes: [] } },
  );
  const existing = new Map(data.menus.nodes.map((node) => [node.handle, node]));
  const same = (a: MenuItem[], b: StoreMenuItem[] = []): boolean =>
    a.length === b.length &&
    a.every((item, index) => {
      const other = b[index];
      return (
        item.title === other.title &&
        item.type === other.type &&
        (item.resourceId ?? null) === (other.resourceId ?? null) &&
        (item.type !== 'HTTP' || item.url === other.url) &&
        same(item.items, other.items)
      );
    });
  for (const [handle, menu] of Object.entries(content.menus)) {
    const items = menu.links.map(toItem);
    const found = existing.get(handle);
    if (found && found.title === menu.title && same(items, found.items)) {
      log(`menus: ${handle} already matches`);
      continue;
    }
    if (found) {
      const result = await send<{ menuUpdate: { userErrors: UserError[] } }>(
        'menuUpdate',
        `mutation($id: ID!, $title: String!, $handle: String, $items: [MenuItemUpdateInput!]!) { menuUpdate(id: $id, title: $title, handle: $handle, items: $items) { menu { id } userErrors { field message code } } }`,
        { id: found.id, title: menu.title, handle, items },
        () => ({ menuUpdate: { userErrors: [] } }),
      );
      check(`menu ${handle}`, result.menuUpdate);
      log(`menus: ${handle} updated (${items.length} links)`);
    } else {
      const result = await send<{ menuCreate: { userErrors: UserError[] } }>(
        'menuCreate',
        `mutation($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) { menuCreate(title: $title, handle: $handle, items: $items) { menu { id } userErrors { field message code } } }`,
        { title: menu.title, handle, items },
        () => ({ menuCreate: { userErrors: [] } }),
      );
      check(`menu ${handle}`, result.menuCreate);
      log(`menus: ${handle} created (${items.length} links)`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
const steps: Record<Step, () => Promise<void>> = {
  definitions: seedDefinitions,
  glazes: seedGlazes,
  files: seedFiles,
  collections: seedCollections,
  products: seedProducts,
  order: seedOrder,
  publish: seedPublish,
  pages: seedPages,
  blog: seedBlog,
  menus: seedMenus,
};

function printPlan() {
  if (!plan.size) return;
  log(`\n${dry ? 'Would send' : 'Sent'} (mutation ×items, first input):`);
  const width = Math.max(...[...plan.keys()].map((name) => name.length)) + 6;
  for (const [operation, entry] of plan) log(`  ${`${operation} ×${entry.count}`.padEnd(width)} ${entry.sample}`);
  if (uploads.size) {
    const parts = [...uploads].map(([kind, tally]) => plural(tally.count, kind));
    const bytes = [...uploads.values()].reduce((sum, tally) => sum + tally.bytes, 0);
    log(`  uploads: ${parts.join(', ')} (${(bytes / 1024 / 1024).toFixed(1)} MB${dry ? ', read from media/, not sent' : ''})`);
  }
}

try {
  const models = catalog.products.filter((product) => product.media.some((entry) => entry.kind === 'model')).length;
  const photos = catalog.products.reduce((sum, product) => sum + product.images.length, 0);
  log(
    `${dry ? 'Dry run for' : 'Seeding'} ${args.store} (Admin API ${args.version}): ${catalog.products.length} products, ` +
      `${catalog.collections.length} collections, ${catalog.glazes.length} glazes, ${Object.keys(catalog.files).length} posters, ` +
      `${models} models, ${photos} photos`,
  );
  if (dry) log('No Shopify calls: the store is treated as empty, and mutations are printed instead of sent.');
  for (const step of STEPS) if (args.only.has(step)) await steps[step]();
  printPlan();
  log(dry ? `\nDry run done: ${planned} API calls planned (status polling not counted). Nothing was sent.` : `\nDone in ${calls} API calls.`);
} catch (error) {
  printPlan();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (work) rmSync(work, { recursive: true, force: true });
}
