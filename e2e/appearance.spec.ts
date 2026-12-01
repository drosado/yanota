import { expect, test } from '@playwright/test';
import { editor } from './helpers';

const bg = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

test('Appearance: theme, palette, fonts, size and width apply at once and survive a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings');
  expect(await bg(page)).toBe('rgb(251, 250, 248)'); // default, light

  await page.getByRole('radio', { name: 'Dark' }).click();
  expect(await bg(page)).toBe('rgb(28, 28, 30)');
  await page.getByRole('radio', { name: 'Light' }).click();
  await page.getByRole('radio', { name: 'Sepia' }).click();
  expect(await bg(page)).toBe('rgb(246, 240, 228)');

  await page.getByRole('combobox', { name: 'Editor font' }).selectOption('Atkinson Hyperlegible');
  const slider = page.getByRole('slider', { name: 'Text size' });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('16 px')).toBeVisible();
  await page.getByRole('radio', { name: 'Narrow' }).click();

  await page.reload();
  expect(await bg(page)).toBe('rgb(246, 240, 228)');
  await page.getByRole('navigation').getByRole('link', { name: /Today/ }).click();
  await expect(editor(page)).toBeVisible();
  const style = await editor(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return { font: s.fontFamily, size: getComputedStyle(document.documentElement).fontSize };
  });
  expect(style.font).toContain('Atkinson Hyperlegible');
  expect(style.size).toBe('16px');
  expect(await page.locator('.page').evaluate((el) => getComputedStyle(el).maxWidth)).toBe('680px');
});

test('Theme "System" follows the operating system', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/settings');
  expect(await bg(page)).toBe('rgb(28, 28, 30)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => bg(page)).toBe('rgb(251, 250, 248)');
});
