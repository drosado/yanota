import { expect, test } from '@playwright/test';
import { createVia, editor, idFromUrl, selectText, stored } from './helpers';

test('graph: empty state, then global and focused views of linked objects', async ({ page }) => {
  await page.goto('/graph');
  await expect(page.getByText('No links yet.')).toBeVisible();

  await page.goto('/');
  await editor(page).click();
  await page.keyboard.type('Call Anna about Apollo');
  await selectText(page, 'Anna');
  await page.locator('.bubble').getByRole('button', { name: /Person/ }).click();
  await selectText(page, 'Apollo');
  await page.locator('.bubble').getByRole('button', { name: /Project/ }).click();
  await expect(editor(page).locator('a')).toHaveCount(2);

  await page.getByRole('navigation').getByRole('link', { name: /Graph/ }).click();
  const canvas = page.locator('.graph-box canvas');
  await expect(canvas).toBeVisible();
  // Something was drawn: the canvas is not blank.
  await expect
    .poll(() =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let painted = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) painted++;
        return painted;
      }),
    )
    .toBeGreaterThan(100);

  // Focused graph from the person page.
  await editor(page).waitFor({ state: 'detached' });
  await page.goto('/type/person');
  await page.getByRole('link', { name: /Anna/ }).click();
  const annaId = idFromUrl(page);
  await page.locator('.page-head').getByRole('link', { name: /Graph/ }).click();
  await expect(page).toHaveURL(`/graph?focus=${annaId}`);
  await expect(page.locator('.page-head')).toContainText('around Anna');
  await page.locator('.page-head select').selectOption('1');
  await page.getByRole('button', { name: /People/ }).click();
  await expect(page.getByRole('button', { name: /People/ })).toHaveClass(/off/);
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page).toHaveURL('/graph');
});

test('calendar shows a meeting created from today’s note, and opens it', async ({ page }) => {
  await page.goto('/');
  await editor(page).click();
  await page.keyboard.type('Dentist appointment');
  await selectText(page, 'Dentist appointment');
  await page.locator('.bubble').getByRole('button', { name: /Meeting/ }).click();
  await expect(page.locator('.toast')).toBeVisible();

  await page.getByRole('navigation').getByRole('link', { name: /Calendar/ }).click();
  const item = page.locator('.cal-day.today .cal-item');
  await expect(item).toHaveText(/09:00 Dentist appointment/);
  await item.click();
  await expect(page.locator('.type-badge')).toHaveText(/Meeting/);
  await expect(page.locator('.prop', { hasText: 'Start' }).locator('input')).toHaveValue(/T09:00$/);
});

test('data survives a reload (IndexedDB)', async ({ page }) => {
  await page.goto('/');
  await createVia(page, page.getByRole('button', { name: /New note/ }));
  await page.locator('.title-input').fill('Persistent note');
  await editor(page).click();
  await page.keyboard.type('still here');
  const id = idFromUrl(page);
  await expect.poll(() => stored(page, id)).toEqual({ title: 'Persistent note', body: 'still here' });
  await page.reload();
  await expect(page.locator('.title-input')).toHaveValue('Persistent note');
  await expect(editor(page)).toHaveText('still here');
});
