// Theme components extend HTMLElement; in Node a bare class is enough to import them.
if (typeof globalThis.HTMLElement === 'undefined') {
  (globalThis as Record<string, unknown>).HTMLElement = class {};
}
// Modules that register custom elements directly need a registry to import in Node.
if (typeof globalThis.customElements === 'undefined') {
  const registry = new Map<string, unknown>();
  (globalThis as Record<string, unknown>).customElements = {
    get: (name: string) => registry.get(name),
    define: (name: string, element: unknown) => registry.set(name, element),
  };
}
// Modules that listen for theme editor events on document need one to import in Node.
if (typeof globalThis.document === 'undefined') {
  (globalThis as Record<string, unknown>).document = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}
// Theme modules read window.theme.strings at import time.
if (typeof globalThis.window === 'undefined') {
  (globalThis as Record<string, unknown>).window = {};
}
