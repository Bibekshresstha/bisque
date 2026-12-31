import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Theme modules import each other through the theme's import map.
      '@theme/global': path('./tests/stubs/theme-global.ts'),
      '@theme/price-scale': path('./theme/assets/price-scale.js'),
      '@theme/scenes': path('./theme/assets/bisque-scenes.js'),
      '@theme/forms': path('./theme/assets/bisque-forms.js'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['./tests/setup.ts'],
  },
});
