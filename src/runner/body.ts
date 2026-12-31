/** Parses AJAX Cart API bodies: JSON, url-encoded or multipart, with Rails-style bracket keys. */

type Bag = Record<string, unknown>;

function assign(target: Bag, key: string, value: string): void {
  // "items[0][properties][Pack]" -> ["items", "0", "properties", "Pack"]
  const parts = key.replace(/\]/g, '').split('[');
  let node: Bag | unknown[] = target;
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    const container = node as Record<string, unknown>;
    if (last) {
      if (part === '' && Array.isArray(node)) (node as unknown[]).push(value);
      else container[part] = value;
      return;
    }
    const nextIsArray = parts[index + 1] === '';
    if (container[part] === undefined) container[part] = nextIsArray ? [] : {};
    node = container[part] as Bag;
  });
}

/** Turns {"0": {...}, "1": {...}} into arrays where Shopify expects lists. */
function listify(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(listify);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Bag);
    if (entries.length && entries.every(([key]) => /^\d+$/.test(key))) {
      return entries.sort(([a], [b]) => Number(a) - Number(b)).map(([, item]) => listify(item));
    }
    return Object.fromEntries(entries.map(([key, item]) => [key, key === 'updates' ? item : listify(item)]));
  }
  return value;
}

export async function parseBody(request: Request): Promise<Bag> {
  const type = request.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json')) {
      const json = (await request.json()) as unknown;
      return json && typeof json === 'object' ? (json as Bag) : {};
    }
    if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
      const form = await request.formData();
      const bag: Bag = {};
      for (const [key, value] of form.entries()) {
        if (typeof value === 'string') assign(bag, key, value);
      }
      return listify(bag) as Bag;
    }
    const text = await request.text();
    if (!text) return {};
    const bag: Bag = {};
    for (const [key, value] of new URLSearchParams(text)) assign(bag, key, value);
    return listify(bag) as Bag;
  } catch {
    return {};
  }
}
