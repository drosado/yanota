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
      outDir = resolve(config.root, config.build.outDir);
    },
    // writeBundle, not closeBundle: closeBundle also runs when the build fails.
    writeBundle(options) {
      const dir = options.dir ?? outDir;
      copyFileSync(resolve(dir, 'index.html'), resolve(dir, '404.html'));
    },
  };
}

/**
 * Content-Security-Policy for production builds (GitHub Pages cannot send headers, so it is a
 * meta tag; the dev server's inline scripts would violate it). Scripts only from this origin;
 * network only to this origin and Dropbox's API hosts. Inline styles are allowed because React
 * and ProseMirror set style attributes.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.dropboxapi.com https://content.dropboxapi.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'yanota-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    },
  };
}

export default defineConfig({
  // `/` locally; the GitHub Pages build sets BASE_PATH=/yanota/.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), spaFallback(), contentSecurityPolicy()],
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
