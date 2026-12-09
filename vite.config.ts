import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { sourceUrl } from './src/config';

const __dirname = dirname(fileURLToPath(import.meta.url));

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
  "connect-src 'self' https://api.dropboxapi.com https://content.dropboxapi.com https://www.googleapis.com https://openidconnect.googleapis.com https://oauth2.googleapis.com",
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

/**
 * Writes licenses.txt into the build: yanota's licence notice, then every third-party package
 * whose code is in the bundle, with its licence file (their licences require the notices to
 * accompany every copy, including minified ones).
 */
function thirdPartyLicenses(): Plugin {
  return {
    name: 'yanota-licenses',
    apply: 'build',
    generateBundle(_options, bundle) {
      const dirs = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds ?? Object.keys(chunk.modules)) {
          const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id.replace(/^\0/, ''));
          if (m) dirs.add(m[1]);
        }
      }
      const sections = [...dirs].map((dir) => {
        const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')) as {
          name: string;
          version: string;
          license?: string | { type?: string };
          licenses?: { type?: string }[];
        };
        const entries = readdirSync(dir).sort();
        // Every licence file (dual-licensed packages ship LICENSE-MIT and LICENSE-APACHE), plus the
        // NOTICE file that Apache-2.0 section 4(d) requires redistributions to carry.
        const files = entries.filter((f) => /^(licen[cs]e|copying)([.-][\w.-]*)?$/i.test(f) && !/\.([cm]?[jt]s|json|map)$/i.test(f));
        const notices = entries.filter((f) => /^notice(\.(md|txt))?$/i.test(f));
        const fallback = resolve(__dirname, 'licenses', `${pkg.name.replace('/', '__')}.txt`);
        const sources = files.length ? files.map((f) => resolve(dir, f)) : existsSync(fallback) ? [fallback] : [];
        if (!sources.length) this.error(`${pkg.name} ships no licence file: add its licence text to licenses/ (see licenses/README.md)`);
        const text = [...sources, ...notices.map((f) => resolve(dir, f))].map((f) => readFileSync(f, 'utf8').trim()).join('\n\n');
        const license =
          typeof pkg.license === 'string' ? pkg.license
          : pkg.license?.type ?? (pkg.licenses?.map((l) => l.type).filter(Boolean).join(' OR ') || 'unknown');
        return { name: pkg.name, body: `${pkg.name} ${pkg.version}\nLicense: ${license}\n\n${text}` };
      });
      sections.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const header = [
        'yanota — Copyright (C) 2026 Daniel Rosado',
        'Licensed under the GNU General Public License, version 3 or (at your option) any later version.',
        `Source code: ${sourceUrl(SOURCE_REVISION)}`,
        '',
        `This build includes the following ${sections.length} third-party packages.`,
      ].join('\n');
      const rule = '\n\n' + '='.repeat(78) + '\n\n';
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: header + rule + sections.map((s) => s.body).join(rule) + '\n' });
    },
  };
}

const SOURCE_REVISION = process.env.GITHUB_SHA ?? '';

export default defineConfig({
  // `/` locally; the GitHub Pages build sets BASE_PATH=/yanota/.
  base: process.env.BASE_PATH ?? '/',
  define: { __SOURCE_REVISION__: JSON.stringify(SOURCE_REVISION) },
  plugins: [react(), spaFallback(), contentSecurityPolicy(), thirdPartyLicenses()],
  server: { port: 5173, strictPort: true },
  test: {
    environment: 'node',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      include: ['src/**'],
      exclude: ['src/**/__tests__/**', 'src/test-setup.ts', 'src/main.tsx', 'src/mcp/main.ts'],
    },
  },
});
