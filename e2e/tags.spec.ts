import { expect, test } from '@playwright/test';
import { FakeDropbox } from './fake-dropbox';
import { createVia, idFromUrl } from './helpers';

test('tag objects, browse by tag, rename and delete a tag — synced to Dropbox', async ({ browser }) => {
  const dropbox = new FakeDropbox();
  const ctx = await browser.newContext();
  await dropbox.attach(ctx);
  const page = await ctx.newPage();
  const tagInput = page.getByRole('textbox', { name: 'Add tag' });

  // A meeting, tagged with a brand-new tag.
  await page.goto('/type/meeting');
  await createVia(page, page.getByRole('button', { name: /New meeting/ }));
  await page.locator('.title-input').fill('Budget review');
  const meetingId = idFromUrl(page);
  await tagInput.fill('#Finance');
  await tagInput.press('Enter');
  await expect(page.locator('.tags-editor').getByRole('link', { name: '#Finance' })).toBeVisible();

  // A person, tagged with the same tag picked from the suggestions (navigating in-app, like a user).
  await page.getByRole('navigation').getByRole('link', { name: /People/ }).click();
  await createVia(page, page.getByRole('button', { name: /New person/ }));
  await page.locator('.title-input').fill('Anna');
  await tagInput.click();
  await tagInput.pressSequentially('fin');
  await page.getByRole('option', { name: '#Finance' }).click();
  await expect(page.locator('.tags-editor .tag-pill')).toHaveCount(1);

  // Follow the pill to the tag page: both objects are there.
  await page.locator('.tags-editor').getByRole('link', { name: '#Finance' }).click();
  await expect(page.locator('.type-badge')).toHaveText(/Tag/);
  const tagId = idFromUrl(page);
  const tagged = page.locator('section.tagged');
  await expect(tagged.getByRole('link', { name: /Budget review/ })).toBeVisible();
  await expect(tagged.getByRole('link', { name: /Anna/ })).toBeVisible();

  // Files in Dropbox: the tag is its own file; the meeting references it by id.
  await expect.poll(() => dropbox.files.get(`/tags/${tagId.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toMatch(/type: tag\ntitle: Finance\n/);
  await expect.poll(() => dropbox.files.get(`/meetings/${meetingId.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).toContain(`tags:\n  - ${tagId}`);

  // Rename + recolor on the tag page; the meeting's pill follows.
  await page.locator('.title-input').fill('Money');
  await page.locator('.prop', { hasText: 'Color' }).locator('select').selectOption('red');
  await expect(page.locator('section.tagged h3')).toContainText('#Money');
  await tagged.getByRole('link', { name: /Budget review/ }).click();
  const pill = page.locator('.tags-editor').getByRole('link', { name: '#Money' });
  await expect(pill).toBeVisible();
  await expect(pill).toHaveCSS('color', 'rgb(220, 38, 38)');

  // Delete the tag: it disappears from the meeting, locally and in Dropbox.
  await pill.click();
  page.once('dialog', (d) => {
    expect(d.message()).toBe('Delete tag “Money”? It will be removed from 2 objects.');
    void d.accept();
  });
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('navigation').getByRole('link', { name: /Meetings/ }).click();
  await page.locator('.page').getByRole('link', { name: /Budget review/ }).click();
  await expect(page.locator('.tags-editor .tag-pill')).toHaveCount(0);
  await expect.poll(() => dropbox.files.has(`/tags/${tagId.toLowerCase()}.md`), { timeout: 10_000 }).toBe(false);
  await expect.poll(() => dropbox.files.get(`/meetings/${meetingId.toLowerCase()}.md`)?.content ?? '', { timeout: 10_000 }).not.toContain(tagId);
});
