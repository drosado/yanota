/**
 * Two "devices" (browser contexts with separate IndexedDB) syncing through a fake Dropbox,
 * exercising the real DropboxStorage adapter over HTTP.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { FakeDropbox } from './fake-dropbox';
import { createVia, editor, idFromUrl, stored } from './helpers';

async function device(browser: Browser, dropbox: FakeDropbox, path = '/') {
  const ctx = await browser.newContext();
  await dropbox.attach(ctx);
  const page = await ctx.newPage();
  await page.goto(path);
  return page;
}

const synced = (page: Page) => expect(page.locator('.sync-status')).toHaveText(/Synced/, { timeout: 10_000 });

async function syncNow(page: Page) {
  // A window focus triggers a sync (as when switching back to the app).
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await synced(page);
}

test('a note written on one device appears on the other, edits flow back', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const a = await device(browser, dropbox);
  await synced(a);

  await createVia(a, a.getByRole('button', { name: /New note/ }));
  await a.locator('.title-input').fill('Shared plan');
  await editor(a).click();
  await a.keyboard.type('written on A');
  const id = idFromUrl(a);
  await expect.poll(() => dropbox.files.get(`/notes/${id.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toContain('written on A');
  expect(dropbox.files.get(`/notes/${id.toLowerCase()}.md`)!.content).toMatch(/^---\nid: \w+\ntype: note\ntitle: Shared plan\n/);

  const b = await device(browser, dropbox, `/o/${id}`);
  await expect(editor(b)).toHaveText('written on A', { timeout: 10_000 });

  await editor(b).click();
  await b.keyboard.press('End');
  await b.keyboard.type(' and B');
  await expect.poll(() => dropbox.files.get(`/notes/${id.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toContain('written on A and B');

  await a.getByRole('link', { name: /Calendar/ }).click(); // leave the editor so it can reload
  await syncNow(a);
  await a.goto(`/o/${id}`);
  await expect(editor(a)).toHaveText('written on A and B');
});

test('files added to Dropbox by other apps are imported', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  dropbox.put('/people/Grace Hopper.md', '# Grace Hopper\nInvented the compiler.\n');
  const a = await device(browser, dropbox, '/type/person');
  await expect(a.getByRole('link', { name: /Grace Hopper/ })).toBeVisible({ timeout: 10_000 });
  await a.getByRole('link', { name: /Grace Hopper/ }).click();
  await expect(a).toHaveURL('/o/people-Grace-Hopper');
  await expect(editor(a)).toContainText('Invented the compiler.');
});

test('offline edits on both devices: nothing is lost (conflicted copy)', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const a = await device(browser, dropbox);
  await createVia(a, a.getByRole('button', { name: /New note/ }));
  await a.locator('.title-input').fill('Contested');
  const id = idFromUrl(a);
  await expect.poll(() => dropbox.files.get(`/notes/${id.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toContain('title: Contested');

  const b = await device(browser, dropbox, `/o/${id}`);
  await expect(b.locator('.title-input')).toHaveValue('Contested', { timeout: 10_000 });
  await synced(b);

  // B goes offline and edits.
  await b.context().setOffline(true);
  await editor(b).click();
  await b.keyboard.type('version B');
  await expect.poll(async () => (await stored(b, id))?.body).toBe('version B');

  // A edits and syncs.
  await editor(a).click();
  await a.keyboard.type('version A');
  await expect.poll(() => dropbox.files.get(`/notes/${id.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toContain('version A');

  // B comes back online → sync → conflict copy.
  await b.context().setOffline(false);
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => dropbox.files.get(`/notes/${id.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toContain('version B');
  const contents = [...dropbox.files.values()].map((f) => f.content);
  expect(contents.some((c) => c.includes('version A') && c.includes('(conflicted copy'))).toBe(true);
  expect(dropbox.files.get(`/notes/${id.toLowerCase()}.md`)!.content).toContain('version B');
});

test('Settings → Disconnect revokes yanota\'s access at Dropbox and stops syncing', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const a = await device(browser, dropbox, '/settings');
  await synced(a);
  await a.getByRole('button', { name: 'Disconnect' }).click();
  await expect(a.getByRole('button', { name: 'Connect Dropbox' })).toBeVisible();
  expect(dropbox.revoked).toBe(1);
  expect(await a.evaluate(() => localStorage.getItem('yanota.dropbox.tokens'))).toBeNull();
  await expect(a.locator('.sync-status')).toHaveText(/Local only/);
});

test('appearance syncs between devices that turn it on; text size stays per device', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const html = (page: Page) => page.evaluate(() => ({ ...document.documentElement.dataset, size: getComputedStyle(document.documentElement).fontSize }));
  const toggle = (page: Page) => page.getByRole('checkbox', { name: 'Sync appearance across devices' });

  const a = await device(browser, dropbox, '/settings');
  await synced(a);
  await toggle(a).check();
  await a.getByRole('radio', { name: 'Nord' }).click();
  await a.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(() => dropbox.files.get('/.yanota/preferences.md')?.content ?? '', { timeout: 10_000 }).toMatch(/theme: dark\npalette: nord/);

  const b = await device(browser, dropbox, '/settings');
  await synced(b);
  expect(await html(b)).toMatchObject({ palette: 'default' }); // off until turned on
  await toggle(b).check();
  await expect.poll(() => html(b)).toMatchObject({ palette: 'nord', mode: 'dark' });

  // Text size is per device; the palette syncs back to A.
  await b.getByRole('slider', { name: 'Text size' }).fill('18');
  await b.getByRole('radio', { name: 'Sepia' }).click();
  await expect.poll(() => dropbox.files.get('/.yanota/preferences.md')?.content ?? '', { timeout: 10_000 }).toContain('palette: sepia');
  await syncNow(a);
  await expect.poll(() => html(a)).toMatchObject({ palette: 'sepia', mode: 'dark', size: '15px' });
  expect((await html(b)).size).toBe('18px');

  // The file is yanota's own, never a note.
  await b.getByRole('navigation').getByRole('link', { name: /Notes/ }).click();
  await expect(b.getByText('Nothing here yet.')).toBeVisible();
});
