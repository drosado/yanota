import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** GitHub Pages serves 404.html for unknown paths: a copy of index.html lets deep links load the app. */
function spaFallback(): Plugin {
  let outDir = 'dist';
  return {
    name: 'yanota-spa-fallback',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      copyFileSync(resolve(outDir, 'index.html'), resolve(outDir, '404.html'));
    },
  };
}

export default defineConfig({
  // `/` locally; the GitHub Pages build sets BASE_PATH=/yanota/.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), spaFallback()],
  server: { port: 5173, strictPort: true },
  test: {
    environment: 'node',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      include: ['src/**'],
      exclude: ['src/**/__tests__/**', 'src/test-setup.ts', 'src/main.tsx'],
    },
  },
});
