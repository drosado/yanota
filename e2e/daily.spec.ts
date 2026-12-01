import { expect, test, type Page } from '@playwright/test';
import { FakeDropbox } from './fake-dropbox';
import { editor } from './helpers';

const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const synced = (page: Page) => expect(page.locator('.sync-status')).toHaveText(/Synced/, { timeout: 10_000 });
const nav = (page: Page, name: RegExp) => page.getByRole('navigation').getByRole('link', { name }).click();

test('daily notes exist only once written in, and disappear again when emptied', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const ctx = await browser.newContext();
  await dropbox.attach(ctx);
  const page = await ctx.newPage();
  const file = `/daily/${today()}.md`;

  // Opening today and leaving creates nothing.
  await page.goto('/');
  await expect(editor(page)).toBeVisible();
  await synced(page);
  await nav(page, /Calendar/);
  await expect(page.locator('.cal-day.today .cal-num')).not.toHaveClass(/has-daily/);
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // sync now
  await synced(page);
  expect(dropbox.files.has(file)).toBe(false);

  // Writing creates it; the calendar marks the day.
  await page.locator('.cal-day.today .cal-num').click();
  await editor(page).click();
  await page.keyboard.type('Shipped the release');
  await expect.poll(() => dropbox.files.get(file)?.content ?? '', { timeout: 10_000 }).toContain('Shipped the release');
  await nav(page, /Calendar/);
  await expect(page.locator('.cal-day.today .cal-num')).toHaveClass(/has-daily/);

  // Emptying it and leaving deletes it, locally and in Dropbox.
  await page.locator('.cal-day.today .cal-num').click();
  await editor(page).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await nav(page, /Calendar/);
  await expect(page.locator('.cal-day.today .cal-num')).not.toHaveClass(/has-daily/);
  await expect.poll(() => dropbox.files.has(file), { timeout: 10_000 }).toBe(false);
  expect(dropbox.deletes).toEqual([file]);
});

test('empty daily notes left by older versions are cleaned up at startup', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const old = '2026-01-15';
  dropbox.put(`/daily/${old}.md`, `---\nid: daily-${old}\ntype: daily\ntitle: Thursday, 15 January 2026\ndate: ${old}\n---\n`);
  dropbox.put('/daily/2026-01-16.md', '---\nid: daily-2026-01-16\ntype: daily\ntitle: Friday, 16 January 2026\ndate: 2026-01-16\n---\nnot empty\n');
  const ctx = await browser.newContext();
  await dropbox.attach(ctx);
  const page = await ctx.newPage();

  await page.goto('/calendar');
  await synced(page); // first run: the empty note is downloaded
  await page.reload(); // next start: swept, and the delete is synced
  await expect.poll(() => dropbox.files.has(`/daily/${old}.md`), { timeout: 10_000 }).toBe(false);
  expect(dropbox.files.has('/daily/2026-01-16.md')).toBe(true);
});
