import { Drop, Hash, Tag, toValue, type Context, type Emitter, type Liquid, type TagToken, type Template, type TopLevelToken } from 'liquidjs';
import { escapeHtml } from './escape.js';

/** What the runner hands the tags through `globals.__runner`. */
export type RunnerHooks = {
  renderSection: (name: string, context: Context) => Promise<string>;
  renderGroup: (name: string, context: Context) => Promise<string>;
  setLayout: (name: string | null) => void;
  formState: (type: string) => { posted: boolean; errors: string[] | null };
  routes: Record<string, string>;
};

function hooks(context: Context): RunnerHooks {
  const runner = (context.globals as { __runner?: RunnerHooks }).__runner;
  if (!runner) throw new Error('Bisque runner hooks are missing from the render globals');
  return runner;
}

function isEndTag(token: TopLevelToken, name: string): boolean {
  return (token as Partial<TagToken>).name === `end${name}`;
}

/** Reads `{% tag 'name' %}`: the first quoted argument. */
function quotedName(args: string, tag: string): string {
  const match = /^\s*(['"])([^'"]+)\1/.exec(args);
  if (!match) throw new Error(`{% ${tag} %} needs a quoted name`);
  return match[2];
}

/**
 * Tags whose body Shopify never renders inline: `schema` (editor metadata), `doc`
 * (LiquidDoc) and `stylesheet` / `javascript` (compiled into assets). Bisque ships CSS
 * and JS as asset files instead, so these print nothing.
 */
function registerSilentBlock(engine: Liquid, name: string): void {
  engine.registerTag(
    name,
    class extends Tag {
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        while (remain.length > 0) {
          const next = remain.shift() as TopLevelToken;
          if (isEndTag(next, name)) return;
        }
        throw new Error(`{% ${name} %} at line ${token.getPosition()[0]} was never closed`);
      }
      render(): string {
        return '';
      }
    },
  );
}

/** Parses a tag body up to its end tag. */
function parseBody(liquid: Liquid, token: TagToken, remain: TopLevelToken[], name: string): Template[] {
  const templates: Template[] = [];
  const stream = liquid.parser
    .parseStream(remain)
    .on('template', (template: Template) => templates.push(template))
    .on(`tag:end${name}`, () => stream.stop())
    .on('end', () => {
      throw new Error(`{% ${name} %} at line ${token.getPosition()[0]} was never closed`);
    });
  stream.start();
  return templates;
}

const FORM_DEFAULTS: Record<string, { action: string; id: string; className: string; enctype?: boolean }> = {
  product: { action: 'cart_add_url', id: 'product_form', className: 'shopify-product-form', enctype: true },
  cart: { action: 'cart_url', id: 'cart_form', className: 'shopify-cart-form', enctype: true },
  customer: { action: 'contact', id: 'contact_form', className: 'contact-form' },
  contact: { action: 'contact', id: 'contact_form', className: 'contact-form' },
  localization: { action: 'localization', id: 'localization_form', className: 'shopify-localization-form', enctype: true },
};

export function registerShopifyTags(engine: Liquid): void {
  for (const name of ['schema', 'stylesheet', 'javascript', 'doc']) registerSilentBlock(engine, name);

  // {% style %} renders its Liquid inside <style data-shopify>, which the theme editor
  // watches so colour and range changes repaint without a reload.
  engine.registerTag(
    'style',
    class extends Tag {
      private templates: Template[];
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        this.templates = parseBody(liquid, token, remain, 'style');
      }
      *render(context: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        emitter.write('<style data-shopify>');
        yield this.liquid.renderer.renderTemplates(this.templates, context, emitter);
        emitter.write('</style>');
      }
    },
  );

  // {% section 'name' %}: a static section, rendered with its stored settings.
  engine.registerTag(
    'section',
    class extends Tag {
      private sectionName: string;
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        this.sectionName = quotedName(token.args, 'section');
      }
      *render(context: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        emitter.write((yield hooks(context).renderSection(this.sectionName, context)) as string);
      }
    },
  );

  // {% sections 'header-group' %}: every section of a section group, in order.
  engine.registerTag(
    'sections',
    class extends Tag {
      private group: string;
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        this.group = quotedName(token.args, 'sections');
      }
      *render(context: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        emitter.write((yield hooks(context).renderGroup(this.group, context)) as string);
      }
    },
  );

  // {% layout none %} or {% layout 'password' %} picks the layout for this template.
  engine.registerTag(
    'layout',
    class extends Tag {
      private layout: string | null;
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        const args = token.args.trim();
        this.layout = args === 'none' ? null : quotedName(args, 'layout');
      }
      render(context: Context): string {
        hooks(context).setLayout(this.layout);
        return '';
      }
    },
  );

  // {% form 'product', product, id: '...', class: '...' %} ... {% endform %}
  engine.registerTag(
    'form',
    class extends Tag {
      private formType: string;
      private hash: Hash;
      private templates: Template[];
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        this.formType = quotedName(token.args, 'form');
        // Drop the type and an optional positional object; keep `key: value` pairs.
        const rest = token.args.replace(/^\s*(['"])[^'"]+\1\s*,?/, '').replace(/^\s*[\w.[\]'"]+\s*(,|$)/, (match) =>
          match.includes(':') ? match : '',
        );
        this.hash = new Hash(rest);
        this.templates = parseBody(liquid, token, remain, 'form');
      }
      *render(context: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        const runner = hooks(context);
        const defaults = FORM_DEFAULTS[this.formType] ?? { action: 'root_url', id: `${this.formType}_form`, className: '' };
        const named = (yield this.hash.render(context)) as Record<string, unknown>;
        const attributes: Record<string, string> = {};
        for (const [key, value] of Object.entries(named)) {
          const plain = value instanceof Drop ? toValue(value) : value;
          if (plain !== undefined && plain !== null && plain !== false) attributes[key] = String(plain);
        }
        const action =
          defaults.action === 'contact'
            ? `${runner.routes.root_url.replace(/\/$/, '')}/contact#${attributes.id ?? defaults.id}`
            : defaults.action === 'localization'
              ? '/localization'
              : (runner.routes[defaults.action] ?? '/');
        const id = attributes.id ?? defaults.id;
        // Like Shopify, a `class:` parameter replaces the form type's default class.
        const className = attributes.class ?? defaults.className;
        const extra = Object.entries(attributes)
          .filter(([key]) => key !== 'id' && key !== 'class')
          .map(([key, value]) => ` ${key}="${escapeHtml(value)}"`)
          .join('');
        emitter.write(
          `<form method="post" action="${escapeHtml(action)}" id="${escapeHtml(id)}" accept-charset="UTF-8" class="${escapeHtml(className)}"${defaults.enctype ? ' enctype="multipart/form-data"' : ''}${extra}>` +
            `<input type="hidden" name="form_type" value="${escapeHtml(this.formType)}"><input type="hidden" name="utf8" value="✓">`,
        );
        const state = runner.formState(this.formType);
        context.push({ form: { id, errors: state.errors, 'posted_successfully?': state.posted, posted_successfully: state.posted } });
        yield this.liquid.renderer.renderTemplates(this.templates, context, emitter);
        context.pop();
        emitter.write('</form>');
      }
    },
  );

  // {% paginate collection.products by 12 %} ... {% endpaginate %}
  engine.registerTag(
    'paginate',
    class extends Tag {
      private path: string[];
      private by: string;
      private templates: Template[];
      constructor(token: TagToken, remain: TopLevelToken[], liquid: Liquid) {
        super(token, remain, liquid);
        const match = /^\s*([\w.]+)\s+by\s+(.+?)\s*$/.exec(token.args);
        if (!match) throw new Error('{% paginate %} expects "array by size"');
        this.path = match[1].split('.');
        this.by = match[2];
        this.templates = parseBody(liquid, token, remain, 'paginate');
      }
      *render(context: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        const root = (yield this.liquid.evalValue(this.path[0], context)) as Record<string, unknown> | null;
        const items = (yield this.liquid.evalValue(this.path.join('.'), context)) as unknown;
        const list = Array.isArray(items) ? items : [];
        const size = Math.max(1, Number((yield this.liquid.evalValue(this.by, context)) as unknown) || 12);
        const globals = context.globals as { current_page?: number; request?: { path?: string; query?: string } };
        const pages = Math.max(1, Math.ceil(list.length / size));
        const current = Math.min(pages, Math.max(1, Number(globals.current_page) || 1));
        const slice = list.slice((current - 1) * size, current * size);
        const url = (page: number) => {
          const params = new URLSearchParams(globals.request?.query ?? '');
          if (page === 1) params.delete('page');
          else params.set('page', String(page));
          const query = params.toString();
          return `${globals.request?.path ?? '/'}${query ? `?${query}` : ''}`;
        };
        const parts = Array.from({ length: pages }, (_, index) => ({
          title: String(index + 1),
          url: url(index + 1),
          is_link: index + 1 !== current,
        }));
        const paginate = {
          current_page: current,
          current_offset: (current - 1) * size,
          items: list.length,
          page_size: size,
          pages,
          parts,
          previous: current > 1 ? { title: '«', url: url(current - 1), is_link: true } : null,
          next: current < pages ? { title: '»', url: url(current + 1), is_link: true } : null,
          page_param: 'page',
        };
        const scope: Record<string, unknown> = { paginate };
        if (this.path.length === 2 && root && typeof root === 'object') {
          // LiquidJS reads only own properties of plain objects (ownPropertyOnly), so copy those; a Drop keeps its prototype.
          const view = (Object.getPrototypeOf(root) === Object.prototype ? { ...root } : Object.create(root)) as Record<string, unknown>;
          Object.defineProperty(view, this.path[1], { value: slice, enumerable: true });
          scope[this.path[0]] = view;
        }
        context.push(scope);
        yield this.liquid.renderer.renderTemplates(this.templates, context, emitter);
        context.pop();
      }
    },
  );
}
