/** The production build served under /yanota/, as on GitHub Pages. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { FakeDropbox } from './fake-dropbox';
import { FakeGoogle } from './fake-google';
import { editor, selectText } from './helpers';

test('the app works under the /yanota/ base path', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));

  await page.goto('./');
  await expect(page).toHaveURL(/\/yanota\/o\/daily-\d{4}-\d{2}-\d{2}$/);
  await expect(editor(page)).toBeVisible();

  // Sidebar links stay under the base.
  await page.getByRole('navigation').getByRole('link', { name: /Calendar/ }).click();
  await expect(page).toHaveURL(/\/yanota\/calendar$/);

  // Selection → task, then the toast's link, stay under the base too.
  await page.getByRole('navigation').getByRole('link', { name: /Today/ }).click();
  await editor(page).click();
  await page.keyboard.type('Book the venue');
  await selectText(page, 'Book the venue');
  await page.locator('.bubble').getByRole('button', { name: /Task/ }).click();
  await page.locator('.toast').getByRole('link', { name: 'open' }).click();
  await expect(page).toHaveURL(/\/yanota\/o\/[0-9A-Z]{26}$/);
  await expect(page.locator('.type-badge')).toHaveText(/Task/);

  // A deep link loads directly (reload of an in-app URL).
  await page.reload();
  await expect(page.locator('.title-input')).toHaveValue('Book the venue');

  // The Dropbox redirect URI shown in Settings includes the base.
  await page.goto('./settings');
  await page.getByText('Advanced: use your own Dropbox app').click();
  await expect(page.getByText('http://localhost:4174/yanota/auth/dropbox')).toBeVisible();

  expect(failed).toEqual([]);
});

test('the build has a 404.html identical to index.html (GitHub Pages fallback for deep links)', () => {
  const index = readFileSync(new URL('../dist-pages/index.html', import.meta.url), 'utf8');
  expect(readFileSync(new URL('../dist-pages/404.html', import.meta.url), 'utf8')).toBe(index);
  expect(index).toContain('src="/yanota/assets/');
});

test('under the production Content-Security-Policy, Dropbox sync, the editor and the graph work', async ({ page }) => {
  const dropbox = new FakeDropbox();
  await dropbox.attach(page.context());
  await page.addInitScript(() => {
    (window as unknown as { cspViolations: string[] }).cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { cspViolations: string[] }).cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const refused: string[] = [];
  page.on('console', (m) => /Refused to|Content Security Policy/i.test(m.text()) && refused.push(m.text()));

  await page.goto('./');
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("script-src 'self'");
  await expect(page.locator('.sync-status')).toHaveText(/Synced/, { timeout: 10_000 });

  await editor(page).click();
  await page.keyboard.type('Synced under CSP with Anna');
  await selectText(page, 'Anna');
  await page.locator('.bubble').getByRole('button', { name: /Person/ }).click();
  await expect.poll(() => [...dropbox.files.keys()].some((k) => k.startsWith('/people/')), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => [...dropbox.files.keys()].some((k) => k.startsWith('/daily/')), { timeout: 10_000 }).toBe(true);

  await page.getByRole('navigation').getByRole('link', { name: /Graph/ }).click();
  await expect(page.locator('.graph-box canvas')).toBeVisible();

  expect(await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations)).toEqual([]);
  expect(refused).toEqual([]);
});

test('the build ships licenses.txt with every bundled package\'s licence, linked from Settings', async ({ page, request }) => {
  await page.goto('./settings');
  const href = await page.getByRole('link', { name: 'Third-party licences' }).getAttribute('href');
  expect(href).toBe('/yanota/licenses.txt');
  const res = await request.get(new URL(href!, page.url()).toString());
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(text).toMatch(/^yanota — Copyright \(C\) 2026 Daniel Rosado\nLicensed under the GNU General Public License, version 3/);
  for (const pkg of ['react ', 'dexie ', '@tiptap/core ', 'fflate ', 'bezier-js ']) expect(text).toContain(`\n${pkg}`);
  expect(text).toContain('Copyright (c) 2014-2017 David Fahlander'); // dexie's Apache-2.0 NOTICE
  expect(text).not.toContain('no licence file');
});

test('a bundled font loads in the production build, under the Content-Security-Policy', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { cspViolations: string[] }).cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { cspViolations: string[] }).cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const fontRequests: string[] = [];
  page.on('response', (r) => /atkinson-hyperlegible-latin-400-normal.*\.woff2$/.test(r.url()) && fontRequests.push(`${r.status()}`));
  await page.goto('./settings');
  await page.getByRole('combobox', { name: 'Editor font' }).selectOption('Atkinson Hyperlegible');
  await page.getByRole('navigation').getByRole('link', { name: /Today/ }).click();
  await page.locator('.tiptap').click();
  await page.keyboard.type('Legible text');
  await expect.poll(() => page.evaluate(() => document.fonts.check('16px "Atkinson Hyperlegible"'))).toBe(true);
  expect(fontRequests).toEqual(['200']);
  expect(await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations)).toEqual([]);
});

test('the favicons and the home-screen icon load under the /yanota/ base path', async ({ page, request }) => {
  await page.goto('./');
  const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((links) => links.map((l) => (l as HTMLLinkElement).href));
  expect(icons.map((u) => new URL(u).pathname)).toEqual(['/yanota/favicon-32.png', '/yanota/favicon-16.png', '/yanota/apple-touch-icon.png']);
  for (const url of icons) {
    const r = await request.get(url);
    expect(r.status(), url).toBe(200);
    expect(r.headers()['content-type']).toBe('image/png');
  }
  const brandLogo = page.getByRole('navigation').locator('.brand img');
  await expect.poll(() => brandLogo.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(64);
});

test('Google sign-in works under the /yanota/ base path and the Content-Security-Policy', async ({ page, context }) => {
  const google = new FakeGoogle();
  await google.attach(context);
  google.choose = ['me@gmail.com'];
  await page.addInitScript(() => {
    (window as unknown as { cspViolations: string[] }).cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { cspViolations: string[] }).cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto('./settings');
  await page.getByRole('button', { name: 'Connect a Google account' }).click();
  const account = page.getByRole('listitem', { name: 'me@gmail.com' });
  await expect(account.getByText('Connected')).toBeVisible();
  expect(google.signIns[0].redirect_uri).toBe('http://localhost:4174/yanota/auth/google');
  await account.getByRole('button', { name: 'Show calendars' }).click();
  await expect(account.getByRole('list', { name: 'Calendars of me@gmail.com' })).toContainText('Family');
  expect(await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations)).toEqual([]);
});
