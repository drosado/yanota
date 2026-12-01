import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { createVia, editor, idFromUrl } from './helpers';

test('Settings → Export downloads every object as Markdown in a zip', async ({ page }) => {
  await page.goto('/');
  await createVia(page, page.getByRole('button', { name: /New note/ }));
  await page.locator('.title-input').fill('Exported note');
  await editor(page).click();
  await page.keyboard.type('backed up');
  const noteId = idFromUrl(page);
  await page.getByRole('navigation').getByRole('link', { name: /Local only|Synced/ }).click();
  await expect(page.getByText(/^1 object in this browser/)).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export as .zip' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^yanota-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const files = unzipSync(readFileSync(await download.path()));
  expect(Object.keys(files)).toEqual([`notes/${noteId}.md`]);
  const md = strFromU8(files[`notes/${noteId}.md`]);
  expect(md).toMatch(/^---\nid: \w+\ntype: note\ntitle: Exported note\n/);
  expect(md).toMatch(/---\nbacked up\n$/);
});
